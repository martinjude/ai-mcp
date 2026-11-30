import { z } from "zod";
import { artboard, bool, int, items, len, num } from "../schemas.js";
import type { ToolDef } from "./registry.js";

export const documentTools: ToolDef[] = [
  {
    name: "document_file",
    title: "Open, save, close documents",
    category: "document",
    destructive: true,
    description:
      "Document files: list open documents, open a file, save, save_as (.ai, .pdf, .eps), close (refuses to discard unsaved changes unless discard_changes=true), activate (switch documents).",
    input: {
      action: z.enum(["list", "open", "save", "save_as", "close", "activate"]).describe("What to do."),
      path: z.string().optional().describe("open / save_as: absolute file path ('~' works), e.g. '~/Desktop/logo.ai'."),
      format: z.enum(["ai", "pdf", "eps"]).optional().describe("save_as format (default: from the file extension)."),
      document: z.string().optional().describe("Which open document (name). Default: the active one."),
      save: bool("close: save first.").optional(),
      discard_changes: bool("close: close WITHOUT saving (unsaved work is lost). Only when the user asked for it.").optional(),
      editable: bool("save_as pdf: keep Illustrator editing capabilities (default true).").optional(),
    },
    timeoutMs: () => 180_000,
  },
  {
    name: "export",
    title: "Export PNG, JPG, SVG, PDF",
    category: "export",
    readOnly: true,
    description:
      "Export artboards to PNG, JPG, SVG or PDF files (a copy; the document is unchanged). `path` is a file, or a folder for several artboards " +
      "(files are named <document>-<artboard>.<ext>). Example: {format: 'png', path: '~/Desktop/banner.png', scale: 2, transparent: true}.",
    input: {
      format: z.enum(["png", "jpg", "svg", "pdf"]).describe("File format."),
      path: z.string().describe("Output file or folder (ends with '/')."),
      artboards: z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))]).optional().describe("Which artboards: number, name, list, or 'all'. Default: the active one."),
      artboard,
      scale: z.union([z.number(), z.string()]).optional().describe("PNG/JPG: 2 or '2x' = double size; 150 = 150%."),
      width: len("PNG/JPG: output width in pixels (overrides scale).").optional(),
      transparent: bool("PNG: transparent background (default false = white).").optional(),
      quality: int("JPG quality 0-100 (default 85).").optional(),
      text_as: z.enum(["outlines", "svg_text"]).optional().describe("SVG: convert text to outlines (default, looks identical everywhere) or keep it as text."),
      responsive: bool("SVG: omit width/height so it scales to its container.").optional(),
    },
    timeoutMs: () => 180_000,
  },
  {
    name: "undo",
    title: "Undo / redo",
    category: "edit",
    description: "Undo the last change(s) in Illustrator (redo=true to redo). Note: one tool call can create several undo steps; check with capture_view or list_items.",
    input: {
      steps: int("How many steps (default 1).").optional(),
      redo: bool("Redo instead of undo.").optional(),
    },
  },
  {
    name: "menu_command",
    title: "Run a menu command",
    category: "scripting",
    description:
      "Run an Illustrator menu command by its internal id, optionally on `items` (they get selected first). Useful ids: 'group', 'ungroup', 'makeMask', " +
      "'compoundPath', 'expandStyle' (Expand Appearance), 'Live Pathfinder Add', 'OffsetPath v23' (Outline Stroke), 'Live Outline Object', 'selectall', 'deselectall', " +
      "'fitall' (zoom to fit), 'actualsize', 'preview' (toggle outline view). Avoid commands that open dialogs: they block until the user closes them.",
    input: {
      command: z.string().describe("Menu command id, e.g. 'expandStyle'."),
      items,
      artboard,
    },
  },
  {
    name: "run_extendscript",
    title: "Run ExtendScript (advanced)",
    category: "scripting",
    destructive: true,
    description:
      "Last resort when no tool fits: run ExtendScript (ES3 JavaScript) in Illustrator. Available: `app`, `doc` (active document), `log(...)`, " +
      "`toArtboard([x, y])` / `toDocument([x, y])` to convert between document and artboard coordinates, and `L` (this server's helpers, e.g. L.item(id)). " +
      "The value of the last expression (or a `return`) is returned as JSON. Native Illustrator coordinates have y pointing UP.",
    input: {
      code: z.string().describe("ExtendScript code. ES3 only: var (no let/const), no arrow functions, no JSON object."),
      depth: num("How deep to serialize the returned value (default 3).").optional(),
    },
    timeoutMs: () => 120_000,
  },
];
