import { readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { call, connection } from "../bridge.js";
import { getEngine } from "../engine.js";
import { preparePreview } from "../image.js";
import { bundledPanelVersion, paths, SERVER_VERSION } from "../paths.js";
import { artboard, bool, int, items, len } from "../schemas.js";
import { memoryFor } from "./project.js";
import { fail, ok, type ToolDef } from "./registry.js";

export const inspectTools: ToolDef[] = [
  {
    name: "ai_status",
    title: "Check Illustrator connection",
    category: "status",
    readOnly: true,
    description:
      "Check whether Illustrator is connected and get an overview: version, open documents, the active document's artboard size, layers and selection, " +
      "plus your memory: the project brief and notes, the user's artist profile, and open comments to work on. " +
      "Call this FIRST. If it reports connected=false, tell the user the `fix` text and stop.",
    input: {},
    handler: async () => {
      const conn = connection();
      const engine = getEngine();
      const bundled = bundledPanelVersion();
      const base: Record<string, unknown> = {
        connected: conn.state === "connected" || conn.state === "busy",
        state: conn.state,
        message: conn.message,
        fix: conn.fix,
        server: { version: SERVER_VERSION, engineVersion: engine.version },
        panel: conn.panel
          ? { version: conn.panel.panelVersion, illustratorVersion: conn.panel.illustratorVersion, running: conn.panel.running, lastHeartbeatSecondsAgo: Math.round((conn.heartbeatAgeMs ?? 0) / 1000), commandsProcessed: conn.panel.processed }
          : null,
      };
      if (conn.panel && bundled && conn.panel.panelVersion !== bundled) {
        base.panelUpdate = `The open panel is v${conn.panel.panelVersion}; this server ships v${bundled}. Run \`illustrator-mcp install\` and reopen the panel when convenient.`;
      }
      if (!base.connected) return ok(base);
      try {
        const ai = await call<any>("status", {}, { timeoutMs: 15_000 });
        const active = (ai?.openDocuments ?? []).find((d: any) => d.active) ?? null;
        let memory: Record<string, unknown> = {};
        try { memory = memoryFor(active ? { name: active.name, path: active.path ?? null } : null); } catch { /* best effort */ }
        return ok({ ...base, illustrator: ai, ...memory, conventions: "Units: points (1pt = 1px). Origin: top-left of the artboard, y grows DOWN. Rotation: degrees clockwise. Artboards numbered from 1." });
      } catch (e) {
        const r = fail(e);
        return { ...r, content: [{ type: "text", text: JSON.stringify(base, null, 1) }, ...r.content] };
      }
    },
  },
  {
    name: "get_document",
    title: "Inspect the document",
    category: "inspect",
    readOnly: true,
    description: "Describe the active document: color mode, artboards (number, name, size, position), the layer tree, item counts and the current selection.",
    input: { artboard },
  },
  {
    name: "list_items",
    title: "List items",
    category: "inspect",
    readOnly: true,
    description:
      "List the artwork items (paths, text, groups, images...) with their id, name, type, layer, bounds {x, y, width, height}, fill and stroke. " +
      "Top-level items in stacking order (topmost first) unless recursive=true. Use the returned `id` values in every other tool.",
    input: {
      layer: z.string().optional().describe("Only this layer (name)."),
      within: z.union([z.string(), z.number()]).optional().describe("Only the children of this group (id or name)."),
      type: z.enum(["all", "path", "compound_path", "shape", "group", "clip_group", "text", "image", "placed_image", "raster_image", "symbol"]).optional().describe("Only this kind of item ('shape' = path or compound path)."),
      search: z.string().optional().describe("Only items whose name or text contains this."),
      selected_only: bool("Only selected items.").optional(),
      on_artboard: z.union([z.number(), z.string()]).optional().describe("Only items whose center is on this artboard."),
      recursive: bool("Also list items inside groups (default false).").optional(),
      limit: int("Max items (default 150).").optional(),
      artboard,
    },
  },
  {
    name: "get_item",
    title: "Inspect items",
    category: "inspect",
    readOnly: true,
    description:
      "Full details of one or more items: bounds, center, paint, opacity, path points (anchor + handles), text content and styling " +
      "(font, size, alignment, overflow), group children, linked file.",
    input: {
      items,
      max_points: int("Max path points listed per path (default 40, 0 = none).").optional(),
      artboard,
    },
  },
  {
    name: "list_resources",
    title: "List fonts, swatches and more",
    category: "inspect",
    readOnly: true,
    description: "Search installed fonts, or the document's swatches, gradients, spot colors, symbols, graphic styles, brushes, character or paragraph styles.",
    input: {
      kind: z.enum(["fonts", "swatches", "gradients", "spots", "symbols", "graphic_styles", "brushes", "character_styles", "paragraph_styles"]).describe("What to list."),
      search: z.string().optional().describe("Name fragment, e.g. 'helvetica' or 'blue'."),
      limit: int("Max results (default 80).").optional(),
    },
  },
  {
    name: "capture_view",
    title: "See the artwork",
    category: "inspect",
    readOnly: true,
    description:
      "Render the artboard (or some items) to an image so you can SEE the result. Call it after visual changes to check layout, " +
      "overlaps, colors and text, then fix what looks wrong.",
    input: {
      target: z.enum(["artboard", "selection", "items", "document"]).optional().describe("artboard (default), selection, items (pass `items`), or document (all artboards)."),
      items,
      artboard,
      max_size: int("Longest side of the returned image in pixels (default 1024, max 2048).").optional(),
      padding: len("Margin around items (target items/selection).").optional(),
      transparent: bool("Keep transparency (checkerboard-free PNG) instead of a white background.").optional(),
    },
    handler: async (args) => {
      try {
        const maxSize = Math.min(2048, Math.max(64, Number(args.max_size ?? 1024)));
        const file = join(paths.captures, `${process.pid}-${Date.now()}.png`);
        const r = await call<any>("capture", { ...args, max_size: maxSize, output_path: file }, { timeoutMs: 60_000 });
        let png: Buffer;
        try {
          png = readFileSync(r.path ?? file);
        } finally {
          try { unlinkSync(r.path ?? file); } catch { /* gone */ }
        }
        const transparent = args.transparent === true || args.transparent === "true";
        const prev = preparePreview(png, maxSize, transparent ? null : [1, 1, 1]);
        const info = { target: r.target, box: r.box, image: `${prev.width}x${prev.height}px`, note: "Image pixels map to the box above (x/y in artboard points)." };
        return { content: [{ type: "image", data: prev.data.toString("base64"), mimeType: "image/png" }, { type: "text", text: JSON.stringify(info) }] };
      } catch (e) {
        return fail(e);
      }
    },
  },
];
