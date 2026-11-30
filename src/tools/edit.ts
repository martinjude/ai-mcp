import { z } from "zod";
import { anchor, artboard, bool, color, int, item, items, len, num, paint, point } from "../schemas.js";
import type { ToolDef } from "./registry.js";

export const editTools: ToolDef[] = [
  {
    name: "set_style",
    title: "Change fill, stroke, opacity",
    category: "edit",
    description:
      "Change the paint of items: fill and stroke (solid colors, gradients, swatches, 'none'), stroke width/dash/caps/joins, opacity, blend mode, or apply a graphic style. " +
      "Groups and compound paths are painted throughout; text gets its character color changed. " +
      "Example: {items: ['1234'], fill: 'linear-gradient(180deg, #60A5FA, #1E3A8A)', stroke: 'none'}.",
    input: {
      items,
      ...paint,
      stroke_miter_limit: num("Miter limit.").optional(),
      graphic_style: z.string().optional().describe("Apply this graphic style (name from list_resources kind=graphic_styles)."),
      artboard,
    },
  },
  {
    name: "transform",
    title: "Move, resize, rotate",
    category: "edit",
    description:
      "Move, resize, scale, rotate or reflect items. Order applied: size/scale, reflect, rotate, then move. " +
      "Move to an absolute spot with x/y (+anchor) or center, or by an offset with dx/dy. Several items transform together as one unit (as_group, default true). " +
      "Example: {items: ['1234'], width: 200, rotate: 15, center: [960, 540]}.",
    input: {
      items,
      x: len("Move so the bounds' anchor point (default top_left) is at this x.").optional(),
      y: len("Move so the bounds' anchor point is at this y (y grows downward).").optional(),
      anchor: anchor("Which point of the bounds x/y refer to (default top_left)."),
      center: point("Move so the center is at [x, y].").optional(),
      dx: len("Move right by this much (negative = left).").optional(),
      dy: len("Move down by this much (negative = up).").optional(),
      width: len("Resize to this width (keeps proportions if height is not given).").optional(),
      height: len("Resize to this height (keeps proportions if width is not given).").optional(),
      keep_proportions: bool("When both width and height are given: fit inside them (true) or stretch to them exactly (false, default).").optional(),
      scale: z.preprocess((v) => (typeof v === "string" && v.trim().startsWith("[") ? JSON.parse(v) : v), z.union([z.number(), z.string(), z.array(z.number()).min(1).max(2)])).optional().describe("Scale in percent: 150, or [sx, sy]."),
      rotate: num("Rotate by this many degrees, clockwise (negative = counter-clockwise).").optional(),
      reflect: z.enum(["horizontal", "vertical"]).optional().describe("Mirror: horizontal flips left-right, vertical flips top-bottom."),
      origin: anchor("Pivot for scale/rotate/reflect (default center)."),
      as_group: bool("With several items: transform them as one unit (default true) or each around its own center (false).").optional(),
      scale_strokes: bool("Scale stroke widths and effects too (default true).").optional(),
      artboard,
    },
  },
  {
    name: "align_distribute",
    title: "Align and distribute",
    category: "edit",
    description:
      "Align items to the artboard, to each other, or to a key item; and/or distribute them with equal or fixed spacing. " +
      "Default reference: the artboard for one item, the items' combined bounds for several. " +
      "Example: center a logo on the artboard: {items: ['1234'], align: 'center', relative_to: 'artboard'}; row of buttons 24pt apart: {items: [...], distribute: 'horizontal', spacing: 24}.",
    input: {
      items,
      align: z
        .preprocess((v) => (typeof v === "string" && v.trim().startsWith("[") ? JSON.parse(v) : v), z.union([z.string(), z.array(z.string())]))
        .optional()
        .describe("left, hcenter, right, top, vcenter, bottom, or center (both axes). Several allowed: ['left', 'top']."),
      distribute: z.enum(["horizontal", "vertical"]).optional().describe("Distribute along this axis."),
      spacing: len("Exact gap between items when distributing (default: equal gaps).").optional(),
      relative_to: z.string().optional().describe("'artboard', 'selection' (the items' combined bounds), or an item id/name to align to."),
      artboard,
    },
  },
  {
    name: "item_operation",
    title: "Group, arrange, duplicate, delete...",
    category: "edit",
    destructive: true,
    description:
      "Structural operations on items: duplicate (offset, count), delete, group, ungroup, bring_to_front / bring_forward / send_backward / send_to_back, " +
      "move_to_layer, move_into_group, rename, lock / unlock, hide / show, clipping_mask (topmost item masks the others), release_clipping_mask, " +
      "compound_path, release_compound_path, outline_text (text to paths), outline_stroke, expand_appearance, embed (linked images), set_note.",
    input: {
      operation: z
        .enum(["duplicate", "delete", "group", "ungroup", "bring_to_front", "bring_forward", "send_backward", "send_to_back", "move_to_layer", "move_into_group", "rename", "lock", "unlock", "hide", "show", "clipping_mask", "release_clipping_mask", "compound_path", "release_compound_path", "outline_text", "outline_stroke", "expand_appearance", "embed", "set_note"])
        .describe("What to do."),
      items,
      name: z.string().optional().describe("New name (rename, group, duplicate, clipping_mask)."),
      layer: z.string().optional().describe("Target layer (move_to_layer); created if missing."),
      group: z.union([z.string(), z.number()]).optional().describe("Target group (move_into_group)."),
      offset: point("duplicate: offset of each copy [dx, dy] (default [20, 20]).").optional(),
      count: int("duplicate: number of copies (default 1); each is offset again from the previous one.").optional(),
      note: z.string().optional().describe("set_note: text stored in the item's Attributes note."),
      artboard,
    },
  },
  {
    name: "pathfinder",
    title: "Combine shapes (pathfinder)",
    category: "edit",
    description:
      "Boolean shape operations on overlapping items: unite, minus_front (top shapes cut the bottom one), minus_back, intersect, exclude, divide, trim, merge, crop, outline. " +
      "Returns the resulting expanded path(s).",
    input: {
      operation: z.enum(["unite", "minus_front", "minus_back", "intersect", "exclude", "divide", "trim", "merge", "crop", "outline"]).describe("Operation."),
      items,
      name: z.string().optional().describe("Name for the result."),
      artboard,
    },
  },
  {
    name: "update_text",
    title: "Edit text",
    category: "edit",
    description:
      "Change a text item: replace its text, find/replace, restyle all of it (font, size, color, align, leading, tracking...), or style parts with `ranges` " +
      "([{match: 'SALE', color: '#E11D48', font: 'Arial Black'}] or [{start: 0, length: 5, size: 48}]). Point text keeps its position.",
    input: {
      item,
      text: z.string().optional().describe("New text (replaces everything; \\n = new paragraph)."),
      find: z.string().optional().describe("Text to find (all occurrences)."),
      replace: z.string().optional().describe("Replacement for `find`."),
      font: z.string().optional().describe("Font for the whole text."),
      size: len("Font size for the whole text.").optional(),
      color: color("Text color for the whole text.").optional(),
      align: z.enum(["left", "center", "right", "justify", "justify_all"]).optional().describe("Paragraph alignment."),
      leading: z.union([z.number(), z.string()]).optional().describe("Line spacing in points, or 'auto'."),
      tracking: num("Letter spacing in 1/1000 em.").optional(),
      stroke: color("Text outline color.").optional(),
      stroke_width: len("Text outline width.").optional(),
      case: z.enum(["normal", "upper", "small_caps"]).optional().describe("Capitalization."),
      ranges: z
        .preprocess((v) => (typeof v === "string" && v.trim().startsWith("[") ? JSON.parse(v) : v), z.array(z.record(z.string(), z.any())))
        .optional()
        .describe("Style parts of the text: [{match: 'word', color, font, size, tracking, underline, baseline_shift}] or [{start, length, ...}]."),
      keep_position: bool("Keep point text anchored where it was (default true).").optional(),
      artboard,
    },
  },
  {
    name: "select_items",
    title: "Select items",
    category: "edit",
    readOnly: false,
    description: "Set Illustrator's selection (tools that take `items` use the selection when items are omitted). Filter by type/layer/search; mode replace (default), add or remove; items 'none' clears.",
    input: {
      items: z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))]).optional().describe("Ids/names, 'all' or 'none'."),
      type: z.string().optional().describe("Only this kind: path, shape, text, group, image, ..."),
      layer: z.string().optional().describe("Only items on this layer."),
      search: z.string().optional().describe("Only items whose name or text contains this."),
      mode: z.enum(["replace", "add", "remove"]).optional().describe("How to combine with the current selection."),
      artboard,
    },
  },
  {
    name: "apply_effect",
    title: "Apply a live effect",
    category: "edit",
    description:
      "Add a live (non-destructive) effect: drop_shadow (x_offset, y_offset, blur, opacity), gaussian_blur (radius), round_corners (radius), offset_path (offset, join). " +
      "expand=true bakes it into regular paths.",
    input: {
      items,
      effect: z.enum(["drop_shadow", "gaussian_blur", "round_corners", "offset_path"]).optional().describe("Effect."),
      x_offset: len("drop_shadow horizontal offset (default 7).").optional(),
      y_offset: len("drop_shadow vertical offset (default 7).").optional(),
      blur: len("drop_shadow blur (default 5).").optional(),
      opacity: num("drop_shadow opacity 0-100 (default 75).").optional(),
      radius: len("gaussian_blur / round_corners radius.").optional(),
      offset: len("offset_path distance (negative shrinks).").optional(),
      join: z.enum(["miter", "round", "bevel"]).optional().describe("offset_path corner join."),
      expand: bool("Expand the appearance into plain paths after applying.").optional(),
      raw_xml: z.string().optional().describe("Expert: a full <LiveEffect> XML definition instead of `effect`."),
      artboard,
    },
  },
  {
    name: "manage_swatches",
    title: "Create or edit swatches",
    category: "edit",
    description: "Create a named swatch (process or spot color, or a gradient), delete, rename, or change its color. Swatch names can then be used as colors anywhere.",
    input: {
      action: z.enum(["create", "delete", "rename", "set_color"]).describe("What to do."),
      name: z.string().describe("Swatch name."),
      color: color("Color for create / set_color.").optional(),
      spot: bool("create: make a spot color.").optional(),
      new_name: z.string().optional().describe("rename: the new name."),
    },
  },
];

export const structureTools: ToolDef[] = [
  {
    name: "manage_layers",
    title: "Manage layers",
    category: "structure",
    description: "Layers: list, create (optionally as a sublayer of `parent`, at `position`), rename, delete (force=true if not empty), lock, unlock, hide, show, activate, move, set_opacity.",
    input: {
      action: z.enum(["list", "create", "rename", "delete", "lock", "unlock", "hide", "show", "activate", "move", "set_opacity"]).describe("What to do."),
      name: z.string().optional().describe("Layer name (or 'Parent/Child' path)."),
      new_name: z.string().optional().describe("rename: the new name."),
      parent: z.string().optional().describe("create: make it a sublayer of this layer."),
      position: z.string().optional().describe("create/move: 'top', 'bottom', 'above:<layer>' or 'below:<layer>'."),
      opacity: num("set_opacity: 0-100.").optional(),
      force: bool("delete: also delete the layer's items.").optional(),
      activate: bool("create: make it the active layer (default true).").optional(),
    },
  },
  {
    name: "manage_artboards",
    title: "Manage artboards",
    category: "structure",
    description:
      "Artboards: list, add (default: same size, to the right of the others), set (x/y relative to artboard 1, width, height), remove, activate, rename, " +
      "fit_to_items / fit_to_selection (with padding).",
    input: {
      action: z.enum(["list", "add", "set", "remove", "activate", "rename", "fit_to_items", "fit_to_selection"]).describe("What to do."),
      artboard,
      name: z.string().optional().describe("add/rename/set: artboard name."),
      x: len("add/set: left edge, relative to artboard 1.").optional(),
      y: len("add/set: top edge, relative to artboard 1 (y down).").optional(),
      width: len("add/set: width.").optional(),
      height: len("add/set: height.").optional(),
      items,
      padding: len("fit_*: margin around the art.").optional(),
      activate: bool("add: make it active (default true).").optional(),
    },
  },
];
