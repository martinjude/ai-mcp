# illustrator-mcp — Adobe Illustrator MCP server

An MCP (Model Context Protocol) server for Adobe Illustrator, in two parts:

- a **dockable panel** inside Illustrator (Window ▸ Extensions ▸ Illustrator MCP) that shows whether the connection is live
- a **server** that MCP clients (Claude Code, Claude Desktop and others) launch

```
MCP client ──stdio──▶ illustrator-mcp server ──HTTP 127.0.0.1──▶ Illustrator MCP panel ──evalScript──▶ Illustrator
 (Claude…)            (Node, this repo)        port+token in       (CEP panel, Node.js)       (ExtendScript engine,
                                                panel.json                                      hot-loaded from jsx/lib)
```

## Setup

```bash
npm install && npm run build
node dist/index.js install        # links the panel for every Illustrator version, enables unsigned panels
```

Then:
1. **Restart Illustrator.** It only scans for new panels at launch.
2. Open **Window ▸ Extensions ▸ Illustrator MCP** and dock it anywhere. Illustrator remembers it in your workspace.
3. Register the server with your client. **Copy setup** in the panel (or `node dist/index.js config`) gives the exact command, for example:
   ```bash
   claude mcp add illustrator -- node /absolute/path/to/illustrator-mcp/dist/index.js
   ```

### The panel

| Dot | Meaning |
|---|---|
| 🟢 green | Connected: at least one MCP server is running (the client name is shown) |
| 🔵 blue, pulsing | Working on a command (its name is shown) |
| 🟠 orange | The bridge is ready, waiting for an MCP client |
| ⚪ gray | Stopped (click **Start**) |
| 🔴 red | Error (for example, the shared folder isn't writable) |

The panel also shows the Illustrator version, the active document, the connected clients, a command counter, the engine
version and a log of every command with its duration and errors.
**Test** runs a round trip through Illustrator's scripting engine. **Start automatically** (on by default) starts the
bridge whenever the panel opens.

`node dist/index.js doctor` checks everything from the terminal: the panel install, debug mode, the Illustrator
versions found and the live connection.

## Staying compatible with new Illustrator versions

- **One install covers every version.** The panel is installed in the per-user CEP folder (not inside an
  Illustrator version folder). Its manifest accepts Illustrator 23 through 99, so new versions pick it up with
  no changes. `install` also enables unsigned panels for CEP runtimes 9–16, ahead of future releases.
- **The panel is thin.** It only relays scripts and shows status. All Illustrator logic (the *engine*, `jsx/lib/*.jsx`)
  ships with the server and is hot-loaded by content hash. Updating the server (`git pull && npm run build`) updates
  Illustrator on the next tool call, with no reinstall and no restart.
- **Linked by default.** `install` symlinks the panel to this repo, so panel updates arrive too (close and reopen the panel).
  Use `install --copy` if you prefer a frozen copy. `ai_status` then tells you when it's outdated.
- **Features are detected at runtime.** `ai_status` reports `capabilities`. For example, item ids use Illustrator's
  `uuid` (2020+), with a fallback for older versions.
- **Localization-proof.** No localized names are used: menu commands are internal ids, and documents are created
  without localized presets. A French, German or Japanese Illustrator behaves the same.
- **Versioned protocol.** If a newer server needs a newer panel, it says so and tells you how to fix it.
- If Adobe someday replaces CEP with UXP for Illustrator, only `panel/` needs porting. The engine and the server
  don't change.

## Built for smaller models

- **SVG/CSS conventions everywhere.** Points (= px), origin at the **top-left of the artboard**, **y pointing down**,
  rotation **clockwise**, `#RRGGBB` colors, CSS gradients (`linear-gradient(180deg, #60A5FA, #1E3A8A)`) and SVG path
  data. Illustrator's native y-up, document-wide coordinates never leak into the API.
- **`add_svg`**: models are good at writing SVG, so icons, logos and illustrations can be made in one call and come
  out as editable vectors.
- **28 focused tools** with plain-language descriptions, enums, defaults and examples. Usage instructions are sent at
  initialization, and the resource `illustrator-mcp://guide` holds a cookbook.
- **Lenient inputs**: `"100"`, `"[10,20]"`, `"true"`, `"10mm"`, `"1in"`, `"white"`, `[255,128,0]`, `"cmyk(0,50,100,0)"`,
  swatch names, `"Top Center"` anchors and item names in any case are all accepted.
- **Smart defaults**: no position → centered on the artboard; no `items` → the selection; new shapes get a black fill
  like SVG (stroke-only if you only give a stroke); text box height is estimated to fit.
- **Every change returns geometry**: each modifying tool returns the affected items' `id`, `bounds {x, y, width, height}`,
  paint and layer, so the model always knows where things are.
- **Errors that teach**: each error has a code, a message and a hint ("Did you mean: Title?", the list of layers,
  artboards or close font names, "Unlock it with item_operation…").
- **Feedback loop**: `capture_view` returns a picture of the artboard or of specific items. Warnings flag
  overflowing text boxes and items on hidden layers.
- **Safe**: `document_file close` refuses to discard unsaved work unless told to. `ILMCP_READONLY=1` exposes only the
  inspection tools, and `ILMCP_DISABLE=scripting,document` hides tool groups.

## Tools

| Group | Tools |
|---|---|
| Status / inspect | `ai_status`, `get_document`, `list_items`, `get_item`, `list_resources`, `capture_view` |
| Create | `create_document`, `draw_shape`, `draw_path`, `add_text`, `add_svg`, `place_image` |
| Edit | `set_style`, `transform`, `align_distribute`, `item_operation`, `pathfinder`, `update_text`, `select_items`, `apply_effect`, `manage_swatches`, `undo` |
| Structure | `manage_layers`, `manage_artboards` |
| Files | `document_file`, `export` |
| Advanced | `menu_command`, `run_extendscript` |

## Development

```bash
npm test            # build + ES3 lint of the engine + end-to-end test with a simulated panel
npm run test:live   # every tool against the real Illustrator (panel open), in a throwaway document closed without saving
```

- The engine (`jsx/lib`) must stay **ES3** and ASCII-only: no `let`/`const`, arrow functions, `JSON` or
  `Array#forEach`, and no reserved words as property names (`o["in"]`, not `o.in`). `npm run check:jsx` enforces
  this and checks that every tool maps to an engine command.
- Edits to `jsx/lib` reach Illustrator on the next tool call.
- To add a tool, register a command in `jsx/lib` with `L.register("name", { modifies: true }, fn)`, then add a
  `ToolDef` with the same name in `src/tools`.
- Shared folder: `~/Library/Application Support/illustrator-mcp` (macOS) or `%APPDATA%\illustrator-mcp` (Windows).
  Override it with `ILMCP_HOME`, which must then be set for Illustrator too.
- The panel listens on `127.0.0.1` only (port 47820, or a random one if that's taken), and requires a random token
  stored in `panel.json` (mode 600). Requests that carry a browser `Origin` header are refused.
