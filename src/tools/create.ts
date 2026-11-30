import { unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { call } from "../bridge.js";
import { paths } from "../paths.js";
import { artboard, bool, color, int, len, num, paint, placement, point, target } from "../schemas.js";
import { fail, ok, type ToolDef } from "./registry.js";

const textStyle = {
  font: z.string().optional().describe("Font: PostScript name ('Arial-BoldMT'), 'Family Style' ('Arial Bold') or family ('Arial'). See list_resources kind=fonts."),
  size: len("Font size.").optional(),
  color: color("Text color (default black).").optional(),
  align: z.enum(["left", "center", "right", "justify", "justify_all"]).optional().describe("Paragraph alignment."),
  leading: z.union([z.number(), z.string()]).optional().describe("Line spacing in points, or 'auto'."),
  tracking: num("Letter spacing in 1/1000 em (e.g. 50, -20).").optional(),
  stroke: color("Text outline color.").optional(),
  stroke_width: len("Text outline width.").optional(),
  case: z.enum(["normal", "upper", "small_caps"]).optional().describe("Capitalization."),
  underline: bool("Underline.").optional(),
};

export const createTools: ToolDef[] = [
  {
    name: "create_document",
    title: "Create a document",
    category: "create",
    description: "Create a new Illustrator document (it becomes the active one). Several artboards are laid out in a grid.",
    input: {
      width: len("Artboard width (default 1920).").optional(),
      height: len("Artboard height (default 1080).").optional(),
      color_mode: z.enum(["rgb", "cmyk"]).optional().describe("rgb for screen (default), cmyk for print."),
      artboards: int("Number of artboards (default 1).").optional(),
      columns: int("Artboards per row (default: all in one row).").optional(),
      artboard_spacing: len("Gap between artboards (default 40).").optional(),
      artboard_names: z.preprocess((v) => (typeof v === "string" && v.startsWith("[") ? JSON.parse(v) : v), z.array(z.string())).optional().describe("Names for the artboards, in order."),
      background: color("Optional background color: adds a full-artboard rectangle named 'Background' on each artboard.").optional(),
    },
  },
  {
    name: "draw_shape",
    title: "Draw a shape",
    category: "create",
    description:
      "Draw a rectangle (optionally rounded), ellipse, circle, polygon, star, triangle or line. Position with x/y (+anchor) or center; " +
      "with no position the shape is centered on the artboard. Default paint: black fill, no stroke (if you give only a stroke, there is no fill). " +
      "Example: {shape: 'rectangle', x: 40, y: 40, width: 300, height: 120, corner_radius: 12, fill: '#2563EB', name: 'Button'}.",
    input: {
      shape: z.enum(["rectangle", "rounded_rectangle", "ellipse", "circle", "polygon", "star", "triangle", "line"]).describe("Shape kind."),
      width: len("Width (rectangle, ellipse, triangle).").optional(),
      height: len("Height (rectangle, ellipse, triangle).").optional(),
      radius: len("Radius (circle, polygon, star).").optional(),
      corner_radius: len("Rounded corners (rectangle).").optional(),
      sides: int("Polygon sides (default 6).").optional(),
      points: int("Star points (default 5).").optional(),
      inner_radius: len("Star inner radius (default half the radius).").optional(),
      from: point("Line start [x, y].").optional(),
      to: point("Line end [x, y].").optional(),
      rotation: num("Rotation in degrees, clockwise.").optional(),
      ...placement,
      ...paint,
      ...target,
    },
  },
  {
    name: "draw_path",
    title: "Draw a path",
    category: "create",
    description:
      "Draw any outline: give `points` ([[x,y], ...], optionally with bezier handles {x, y, in: [x,y], out: [x,y]}, or smooth=true for an automatic curve), " +
      "or `svg_path` with SVG path data ('M 0 0 C 50 -40 100 40 150 0 Z'; all commands incl. arcs; several subpaths make a compound path with holes). " +
      "Coordinates are artboard points (y down), shifted by offset_x/offset_y and multiplied by scale. Closed paths default to a black fill; open paths to a 1pt black stroke.",
    input: {
      points: z.preprocess((v) => (typeof v === "string" && v.trim().startsWith("[") ? JSON.parse(v) : v), z.array(z.any()).min(2)).optional().describe("[[x, y], ...] or [{x, y, in: [x, y], out: [x, y]}, ...]."),
      svg_path: z.string().optional().describe("SVG path data (the `d` attribute)."),
      closed: bool("Close the path (points mode; svg_path uses Z).").optional(),
      smooth: bool("Make a smooth curve through the points (points mode).").optional(),
      fill_rule: z.enum(["nonzero", "evenodd"]).optional().describe("How overlapping subpaths fill (svg_path with several subpaths)."),
      offset_x: len("Added to every x.").optional(),
      offset_y: len("Added to every y.").optional(),
      scale: num("Multiplies every coordinate (before the offset).").optional(),
      artboard,
      ...paint,
      ...target,
    },
  },
  {
    name: "add_text",
    title: "Add text",
    category: "create",
    description:
      "Add text. Point text by default: x/y place the text's bounding box (anchor top_left by default; anchor top_center/center also sets the alignment). " +
      "Give box_width (and optionally box_height) for a wrapping text box, or on_path (a path id) for text along a path. " +
      "Use \\n for new paragraphs. Example: {text: 'Hello', x: 960, y: 100, anchor: 'top_center', font: 'Helvetica Bold', size: 72, color: '#111111'}.",
    input: {
      text: z.string().describe("The text. \\n starts a new paragraph."),
      ...textStyle,
      box_width: len("Make a wrapping text box this wide.").optional(),
      box_height: len("Text box height (default: estimated to fit).").optional(),
      on_path: z.union([z.string(), z.number()]).optional().describe("Put the text along this path (id or name)."),
      rotation: num("Rotation in degrees, clockwise.").optional(),
      opacity: num("Opacity 0-100.").optional(),
      ...placement,
      ...target,
    },
  },
  {
    name: "add_svg",
    title: "Import SVG markup",
    category: "create",
    description:
      "Create artwork from SVG markup (or an .svg file): the fastest way to make icons, logos and illustrations. Pass a complete <svg> document. " +
      "Result: a group (editable vector paths) positioned with x/y or center, optionally scaled to width/height (keeps proportions). " +
      "Tip: use a viewBox; gradients, strokes, opacity and text are supported.",
    input: {
      svg: z.string().optional().describe('SVG markup, e.g. \'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#f59e0b"/></svg>\'.'),
      path: z.string().optional().describe("Or an absolute path to an .svg file."),
      width: len("Scale to this width (keeps proportions unless keep_proportions=false).").optional(),
      height: len("Scale to this height.").optional(),
      keep_proportions: bool("Default true.").optional(),
      ungroup: bool("Ungroup the result into separate items.").optional(),
      rotation: num("Rotation in degrees, clockwise.").optional(),
      opacity: num("Opacity 0-100.").optional(),
      ...placement,
      ...target,
    },
    command: "import_svg",
    handler: async (args) => {
      let tmp: string | null = null;
      try {
        if (!args.svg && !args.path) return fail(new Error("Pass `svg` (markup) or `path` (an .svg file)."));
        const a = { ...args };
        if (args.svg) {
          let svg = String(args.svg).trim();
          if (!/<svg[\s>]/i.test(svg)) return fail(new Error("`svg` must contain an <svg> element. Example: <svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 100 100\">...</svg>"));
          if (!/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/.test(svg)) svg = svg.replace(/<svg(?=[\s>])/i, '<svg xmlns="http://www.w3.org/2000/svg"');
          if (/xlink:href/.test(svg) && !/xmlns:xlink/.test(svg)) svg = svg.replace(/<svg(?=[\s>])/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
          if (!/^<\?xml/.test(svg)) svg = '<?xml version="1.0" encoding="UTF-8"?>\n' + svg;
          mkdirSync(paths.captures, { recursive: true });
          tmp = join(paths.captures, `import-${process.pid}-${Date.now()}.svg`);
          writeFileSync(tmp, svg, "utf8");
          a.path = tmp;
          delete a.svg;
        }
        return ok(await call("import_svg", a, { timeoutMs: 60_000 }));
      } catch (e) {
        return fail(e);
      } finally {
        if (tmp) try { unlinkSync(tmp); } catch { /* gone */ }
      }
    },
  },
  {
    name: "place_image",
    title: "Place an image file",
    category: "create",
    description: "Place an image or vector file (PNG, JPG, TIFF, PSD, PDF, AI, EPS; SVG is imported as editable vectors). Linked by default; embed=true embeds it.",
    input: {
      path: z.string().describe("Absolute file path ('~' works)."),
      width: len("Scale to this width (keeps proportions).").optional(),
      height: len("Scale to this height.").optional(),
      keep_proportions: bool("Default true.").optional(),
      embed: bool("Embed the file in the document instead of linking it.").optional(),
      rotation: num("Rotation in degrees, clockwise.").optional(),
      opacity: num("Opacity 0-100.").optional(),
      ...placement,
      ...target,
    },
    timeoutMs: () => 120_000,
  },
];

