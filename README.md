# illustrator-mcp: Adobe Illustrator MCP server + agent panel

An MCP (Model Context Protocol) server for Adobe Illustrator, in two parts:

- a **dockable panel** inside Illustrator (Window ▸ Extensions ▸ Illustrator MCP) that runs your agent
  (Claude Code, Codex or opencode) right inside Illustrator, with Figma-like comments, project memory and skills
- a **server** that MCP clients launch

```
Agent (Claude…) ──stdio──▶ illustrator-mcp server ──HTTP 127.0.0.1──▶ Illustrator MCP panel ──evalScript──▶ Illustrator
 in the panel's            (Node, this repo)        port+token in       (CEP panel, Node.js)       (ExtendScript engine,
 Agent tab                                          panel.json                                      hot-loaded from jsx/lib)
```

## Setup

```bash
npm install && npm run build
node dist/index.js install        # links the panel, enables unsigned panels, registers "illustrator" with Claude Code
```

Then restart Illustrator once and open **Window ▸ Extensions ▸ Illustrator MCP**. That's it: no terminal,
no copying MCP settings. If you move or rename this folder, run `node dist/index.js install` again from the
new location (`doctor` tells you when the panel or Claude Code still point to an old path).

## The panel

**Studio** tab
- **Session**: pick the agent (Claude Code, Codex, opencode; missing ones are greyed out), the permission
  mode, and start it in the **Agent** tab (or **Terminal** to use Terminal.app). The session opens in the
  folder of the active document, with Illustrator connected.
- **Memory**: edit the project **Brief**, your **Artist profile** and the **Skills** (see below).
- **Tools**: every MCP tool with its description. **Connection**: bridge status, Start/Stop, Test.
- **Activity**: every command with a human label (“Drawing a circle "Sun"”), its duration and errors.

**Agent** tab: a real terminal running the agent (xterm.js + a pseudo-terminal host running on your own Node).
Quick chips type common requests: *Do the comments*, *Critique*, *Prep for After Effects*, *Learn my style*,
*Fill the brief*. ⌘C / ⌘V / ⌘K work. The session lives as long as the panel is open.

**Comments** tab: Figma-like comments. Select something in Illustrator, write what should change, **+ Comment**:
a numbered orange pin appears on it (on a locked, non-printing “ILMCP Comments” layer that exports and
captures skip). Reply, resolve, delete, click to zoom to it, toggle the pins. **Send to agent** asks the agent to
work through them: it reads them with `list_comments`, makes the changes and resolves each one with a summary.
Pins follow their items when they move.

**Bit**, the 8-bit robo-skull mascot, shows what the agent is doing: sleeping (no agent), thinking (HUD scan),
**planning** (plan mode, checks off a list), looking (inspect calls, target reticle), shredding its guitar
(edits), waiting for you (a permission prompt or question; the Agent tab badge flashes), rock horns when a
turn is done, and glitching on errors. Its eyes follow your cursor; hover, click, pet or drag it, and try
typing `rock` or `a7x` with the panel focused. The line under the header says what the agent is doing (red
while thinking, white while planning, cyan while inspecting, amber while editing, green when done). Turn
animations off in Studio ▸ Connection.

## Memory: what the agent knows

| Where | What |
|---|---|
| `<project>/.claude/CLAUDE.md` (next to the saved .ai) | **Project brief**: type of work, deliverables & formats, style & look, palette, typography, inspirations, audience & tone, brand rules, production specs, instructions. A generated **snapshot** of the document (artboards, layers, fonts and colors in use, images). **Working rules**. Dated **Notes**. Claude Code loads it automatically. |
| `~/Library/Application Support/illustrator-mcp/profile.md` | Your **artist profile**, shared by every project: about you, taste & style, dislikes, go-to fonts, palettes, clients, working habits, tools & plugins, and a feedback log. Given to every Claude session at start (SessionStart hook) and returned by `ai_status`. |
| `<project>/.claude/comments.json` | Comments of the documents in that folder. |
| `<project>/.claude/settings.json` | The project's permission mode. |
| `<project>/.claude/skills/` | Skills enabled for the project. |

The agent keeps memory current itself (`project_memory`): when you state a lasting preference (“I never use
drop shadows”), it adds it to your profile; project decisions go to the notes; brief topics to the brief.
For Codex and opencode, an `AGENTS.md` pointing to `.claude/CLAUDE.md` is written when they're launched.

## Skills

Recipes for Illustrator techniques, copied into each project's `.claude/skills/` (Claude Code loads them on
demand) and served to any client by `get_skill`:

| Skill | For |
|---|---|
| `illustrator` | The cookbook: coordinates, shapes, text, layout, export, run_extendscript rules |
| `ae-handoff` | Preparing assets for After Effects: one element per top-level layer, names, comp-sized artboards, AE-safe appearance, import settings |
| `3d-classic` | 3D and Materials / 3D (Classic), faux extrusions, long shadows, isometric projection |
| `halftone` | Vector dot/line halftones (scripted, any falloff) and Color Halftone |
| `shape-gradient` | Shape blends, gradients on strokes, grain, when to use freeform/mesh |
| `poster-layout` | Formats, bleed, grids, type hierarchy, print export |
| `social-formats` | Sizes and safe zones for Instagram, TikTok, YouTube, LinkedIn, X; multi-format workflow |
| `brand-kit` | Swatches, logo variants, clear space, type styles, brand sheet |

Add your own in Studio ▸ Skills ▸ **New skill** (stored in `~/Library/Application Support/illustrator-mcp/skills/`),
or `illustrator-mcp skills new risograph-print`. Toggle skills per project in the same sheet.

## Permissions and plan mode

New projects use **All Illustrator tools**: every Illustrator tool (including `run_extendscript`) runs without
asking; shell commands and file edits still ask. Other modes: *Ask every time*, *Standard* (scripts and
open/save/close still ask), *YOLO* (nothing asks). Change it per project in the Session card.
In **plan mode** the agent is told to only look (status, items, captures, comments, skills) and discuss the
creative direction, never to modify or run scripts until you approve the plan; the inspection tools are
marked read-only and pre-approved, so planning never stops for permission prompts.

## CLI

```
illustrator-mcp install | uninstall | doctor | link | unlink | config
illustrator-mcp claude [...]                    Claude Code here, Illustrator connected
illustrator-mcp launch <claude|codex|opencode|custom> [--doc F.ai] [--cwd DIR] [--mode M] [--new-window] [--dry-run]
illustrator-mcp permissions [ask|standard|all|yolo] [--doc F.ai | --dir DIR | --default]
illustrator-mcp brief   [--doc F.ai] [--set section=text ...] [--json]
illustrator-mcp profile [--set section=text ...] [--json]
illustrator-mcp comments <list|add|reply|edit|resolve|reopen|delete|focus|pins|sync> [n] [--text T]
illustrator-mcp skills <list|enable|disable|new|sync> [name] [--doc F.ai]
illustrator-mcp tools
```
`config.json` in the shared folder accepts `terminal` ("iTerm"), `terminalCommand`, `customCommand`
(placeholders `{node} {server} {mcpConfig} {cwd}`), `workingDir` (for unsaved documents), `permissions`
(default mode) and `projectContext: false` (no .claude folders).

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
- **33 focused tools** with plain-language descriptions, enums, defaults and examples. Usage instructions are sent at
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
| Comments | `list_comments`, `reply_comment`, `resolve_comment` |
| Memory & skills | `project_memory`, `get_skill` |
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

The panel is plain HTML/JS (`panel/js`: `panel.js` core + bridge, `studio.js`, `agent.js`, `comments.js`); xterm is
vendored into `panel/vendor` by `npm run build`. Panel errors are appended to `<shared folder>/panel-errors.log`.
To inspect the panel with Chrome DevTools, put a CEP `.debug` file in `panel/` (port 8098) and restart Illustrator.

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
