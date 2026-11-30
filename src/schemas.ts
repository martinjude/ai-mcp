import { z } from "zod";

/*
 * Lenient building blocks. Smaller models often send numbers as strings ("100"), arrays as JSON
 * strings ("[10,20]") or booleans as "true"; we accept those instead of failing validation.
 * The engine coerces again, so these only need to get values past schema validation.
 */

const parseJsonish = (v: unknown) => {
  if (typeof v === "string" && /^\s*[\[{]/.test(v)) {
    try { return JSON.parse(v); } catch { return v; }
  }
  return v;
};
const numberish = (v: unknown) => (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)) ? Number(v) : v);
const boolish = (v: unknown) => (v === "true" || v === "yes" ? true : v === "false" || v === "no" ? false : v);

export const num = (desc: string) => z.preprocess(numberish, z.number()).describe(desc);
export const int = (desc: string) => z.preprocess(numberish, z.number().int()).describe(desc);
export const bool = (desc: string) => z.preprocess(boolish, z.boolean()).describe(desc);

/** A length: points (1pt = 1px) or a string with a unit. */
export const len = (desc: string) => z.preprocess(numberish, z.union([z.number(), z.string()])).describe(`${desc} In points (1pt = 1px); '10mm', '1in', '2cm' also work.`);

const lenItem = z.union([z.number(), z.string()]);

export const point = (desc: string) =>
  z.preprocess(parseJsonish, z.union([z.array(lenItem).min(2).max(2), z.object({ x: lenItem, y: lenItem }), z.string()])).describe(desc);

export const artboard = z
  .union([z.number(), z.string()])
  .optional()
  .describe("Artboard number (1 = first) or name. Coordinates are measured from its top-left corner. Default: the active artboard.");

const refValue = z.union([z.string(), z.number()]);

export const items = z
  .preprocess(parseJsonish, z.union([refValue, z.array(refValue).min(1)]))
  .optional()
  .describe('Items to act on: ids from list_items (e.g. "1234"), item names, "selection", "all", or "layer:<name>". One value or an array. Omit to use the current selection.');

export const item = refValue.describe("One item: its id from list_items (e.g. \"1234\") or its name.");

export const color = (desc: string) =>
  z
    .preprocess(parseJsonish, z.union([z.string(), z.array(z.number()).min(3).max(4), z.record(z.string(), z.any())]))
    .describe(
      `${desc} Accepts '#FF8800', CSS names ('white'), 'rgb(255,136,0)', 'cmyk(0,50,100,0)', 'none', a swatch name, ` +
        "or a gradient: 'linear-gradient(90deg, #ff0000, #0000ff)' / 'radial-gradient(#ffffff, #000000)' or { type, angle, stops: [...] } (CSS angles: 90 = left to right, 180 = top to bottom).",
    );

const ANCHORS = ["top_left", "top_center", "top_right", "center_left", "center", "center_right", "bottom_left", "bottom_center", "bottom_right"] as const;
const ANCHOR_ALIAS: Record<string, string> = {
  topleft: "top_left", top: "top_center", topcenter: "top_center", topright: "top_right", left: "center_left", centerleft: "center_left",
  middleleft: "center_left", middle: "center", centre: "center", right: "center_right", centerright: "center_right", middleright: "center_right",
  bottomleft: "bottom_left", bottom: "bottom_center", bottomcenter: "bottom_center", bottomright: "bottom_right",
};
const anchorish = (v: unknown) => {
  if (typeof v !== "string") return v;
  const k = v.trim().toLowerCase().replace(/[\s\-]+/g, "_");
  return ANCHOR_ALIAS[k.replace(/_/g, "")] ?? k;
};
export const anchor = (desc = "Which point of the item's bounding box x/y refer to (default top_left).") => z.preprocess(anchorish, z.enum(ANCHORS)).optional().describe(desc);

export const blendMode = z
  .string()
  .optional()
  .describe("Blend mode: normal, multiply, screen, overlay, soft_light, hard_light, color_dodge, color_burn, darken, lighten, difference, exclusion, hue, saturation, color, luminosity.");

/** Where the new item goes. */
export const placement = {
  x: len("Left edge (or the `anchor` point) from the artboard's left.").optional(),
  y: len("Top edge (or the `anchor` point) from the artboard's top; y grows downward.").optional(),
  anchor: anchor(),
  center: point("Alternative to x/y: put the item's center here, [x, y].").optional(),
  artboard,
};

/** Paint options shared by every drawing tool and set_style. */
export const paint = {
  fill: color("Fill.").optional(),
  stroke: color("Stroke color.").optional(),
  stroke_width: len("Stroke width (0 removes the stroke).").optional(),
  stroke_dash: z.preprocess(parseJsonish, z.union([z.string(), z.array(lenItem)])).optional().describe("Dash pattern [dash, gap, ...] in points, or 'dashed', 'dotted', 'solid'."),
  stroke_cap: z.enum(["butt", "round", "square"]).optional().describe("Line end caps."),
  stroke_join: z.enum(["miter", "round", "bevel"]).optional().describe("Corner joins."),
  opacity: num("Opacity 0-100.").optional(),
  blend_mode: blendMode,
};

/** Naming / layering options for new items. */
export const target = {
  name: z.string().optional().describe("Name for the new item (shown in the Layers panel; lets you refer to it by name later)."),
  layer: z.string().optional().describe("Layer to put it on (created if missing). Default: the active layer."),
  group: z.union([z.string(), z.number()]).optional().describe("Put it inside this existing group (id or name) instead."),
};
