import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { paths } from "./paths.js";

/*
 * What the agent is doing, for the Illustrator MCP panel: each request carries a short human label,
 * the server's presence file says which command is in flight and which ran last, and Claude Code
 * hooks (sessions launched from the panel) say whether a turn is planning, working or waiting.
 */

export type ActivityKind = "inspect" | "edit" | "export" | "file";

export interface Activity {
  command: string;
  label: string;
  kind: ActivityKind;
}

const READ_ONLY = new Set(["status", "doc_snapshot", "get_document", "list_items", "get_item", "list_resources", "capture", "comment_locate", "comment_target"]);

const short = (v: unknown, max = 32) => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
};
const quoted = (v: unknown, max = 28) => `"${short(v, max)}"`;
const many = (v: unknown) =>
  Array.isArray(v) ? (v.length > 2 ? `${short(v[0], 20)} +${v.length - 1}` : v.map((x) => short(x, 20)).join(", ")) : v === undefined ? "the selection" : short(v, 24);
const words = (s: unknown) => String(s ?? "").replace(/_/g, " ");
const named = (a: Record<string, any>) => (a.name ? ` ${quoted(a.name)}` : "");

function labelFor(command: string, a: Record<string, any>): string {
  switch (command) {
    case "status": return "Checking Illustrator";
    case "doc_snapshot": return "Reading the document overview";
    case "get_document": return "Inspecting the document";
    case "list_items": return a.search ? `Searching for ${quoted(a.search)}` : "Listing the artwork";
    case "get_item": return `Inspecting ${many(a.items)}`;
    case "list_resources": return `Browsing ${words(a.kind ?? "resources")}${a.search ? ` (${short(a.search, 16)})` : ""}`;
    case "capture": return a.target === "items" || a.items ? `Looking at ${many(a.items)}` : "Looking at the artboard";
    case "create_document": return "Creating a new document";
    case "draw_shape": return `Drawing a ${words(a.shape ?? "shape")}${named(a)}`;
    case "draw_path": return `Drawing a path${named(a)}`;
    case "add_text": return `Setting the text ${quoted(a.text ?? "")}`;
    case "import_svg": return `Placing vector artwork${named(a)}`;
    case "place_image": return `Placing ${short(basename(String(a.path ?? "an image")), 30)}`;
    case "set_style": return `Styling ${many(a.items)}`;
    case "transform": return `Transforming ${many(a.items)}`;
    case "align_distribute": return `Aligning ${many(a.items)}`;
    case "item_operation": return `${words(a.operation)}: ${many(a.items)}`;
    case "pathfinder": return `Pathfinder ${words(a.operation)}: ${many(a.items)}`;
    case "update_text": return `Editing the text of ${short(a.item ?? "a text frame", 24)}`;
    case "select_items": return `Selecting ${many(a.items)}`;
    case "apply_effect": return `Adding ${words(a.effect ?? "an effect")} to ${many(a.items)}`;
    case "manage_swatches": return `Swatches: ${words(a.action)}${named(a)}`;
    case "manage_layers": return `Layers: ${words(a.action)}${named(a)}`;
    case "manage_artboards": return `Artboards: ${words(a.action)}${named(a)}`;
    case "document_file": return `${words(a.action)} the document`;
    case "export": return `Exporting ${String(a.format ?? "png").toUpperCase()}${a.path ? ` to ${short(basename(String(a.path)), 24)}` : ""}`;
    case "undo": return a.redo ? "Redoing" : `Undoing ${a.steps ?? 1} step(s)`;
    case "menu_command": return `Menu: ${short(a.command, 28)}`;
    case "run_extendscript": return "Running a custom script";
    case "comment_target": return "Reading the selection for a comment";
    case "comment_locate": return "Locating comments";
    case "comment_pins": return "Updating comment pins";
    case "comment_focus": return "Showing a comment";
    default: return words(command);
  }
}

export function describeCall(command: string, args: Record<string, unknown> = {}): Activity {
  const label = labelFor(command, args as Record<string, any>);
  const kind: ActivityKind = READ_ONLY.has(command) ? "inspect" : command === "export" ? "export" : command === "document_file" ? "file" : "edit";
  return { command, label: short(label, 90), kind };
}

/* ------------------------------------------------------------------ Claude Code sessions (hooks) */

export interface SessionState {
  session: string;
  cwd?: string;
  state: "working" | "planning" | "idle" | "waiting";
  mode?: string;
  since: number;
  turnStartedAt?: number;
  finishedAt?: number;
  message?: string;
  time: number;
}

/** Sessions reported by Claude Code hooks recently (stale files are ignored). */
export function readSessions(maxAgeMs = 6 * 60 * 60 * 1000): SessionState[] {
  const dir = paths.sessions;
  if (!existsSync(dir)) return [];
  const out: SessionState[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const s = JSON.parse(readFileSync(join(dir, f), "utf8")) as SessionState;
      if (s && Date.now() - s.time < maxAgeMs) out.push(s);
    } catch { /* being written */ }
  }
  return out;
}
