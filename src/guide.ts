/** Sent to the client at initialization (kept short: many clients put it in the system prompt). */
export const INSTRUCTIONS = `This server controls Adobe Illustrator.

How to work well:
1. Call ai_status first. If it is not connected, tell the user its "fix" text and stop. If no document is open, call create_document. It also returns your memory: the project brief and notes, the user's artist profile and open comments. Follow them.
2. Coordinates work like SVG/CSS: points (1pt = 1px) from the TOP-LEFT of the artboard, y grows DOWNWARD. Rotation is in degrees clockwise. Artboards are numbered from 1.
3. Look before you edit: list_items gives each item's id, name, type and bounds {x, y, width, height}. Refer to items by id (or by the name you gave them).
4. Give every item you create a clear \`name\`. Creation tools return the new item's id and bounds; use them to place the next items.
5. Colors: '#RRGGBB', CSS names, 'none', or CSS gradients like 'linear-gradient(180deg, #60A5FA, #1E3A8A)'.
6. For icons, logos and illustrations, add_svg with SVG markup is usually the easiest path. For single shapes use draw_shape, for custom outlines draw_path (points or SVG path data), for text add_text.
7. After visual changes, call capture_view to SEE the result, then fix what looks wrong (overlaps, text overflow, alignment).
8. Errors explain what went wrong and list valid options. Read the hint and retry with corrected arguments.
9. run_extendscript is a last resort when no tool fits.
10. Plan mode is for creative direction: only look (ai_status, get_document, list_items, get_item, capture_view, list_comments, get_skill) and discuss layout, hierarchy, type and color. Never modify, run scripts or export until the plan is approved.
11. Comments are the user's requests pinned on artboards/items: list_comments, do the work, then resolve_comment with a one-line summary.
12. Memory: when the user states a lasting preference (taste, fonts, palettes, habits), save it with project_memory update_profile; save project decisions with add_note and brief topics with set_brief.
13. Techniques (After Effects handoff, 3D, halftone, gradients, layouts, social formats): get_skill lists recipes; read one before using it.
More examples: read the resource illustrator-mcp://guide.`;

export const GUIDE = `# Illustrator MCP cookbook

## Conventions
- Units: points. 1pt = 1px at 72 ppi. Strings with units work anywhere a length is expected: "10mm", "0.5in", "2cm".
- Origin: top-left corner of the artboard; x to the right, y DOWN (like SVG / CSS / screen pixels).
- \`artboard\` (number from 1, or name) picks which artboard coordinates refer to; default = the active artboard.
- Rotation: degrees, positive = clockwise. Gradient angles like CSS: 90 = left to right, 180 = top to bottom.
- \`items\`: ids from list_items, names, "selection", "all", or "layer:<name>". Omitted = current selection.
- \`anchor\`: which point of an item's bounds x/y refer to: top_left (default), top_center, center, bottom_right...

## Start
1. ai_status
2. create_document {width: 1080, height: 1080, background: "#F8FAFC"}  (or work in the open document: get_document)

## Shapes
- Card: draw_shape {shape: "rectangle", x: 90, y: 90, width: 900, height: 600, corner_radius: 24, fill: "#FFFFFF", stroke: "#E2E8F0", stroke_width: 2, name: "Card"}
- Circle centered at a point: draw_shape {shape: "circle", center: [540, 540], radius: 120, fill: "#F59E0B", name: "Sun"}
- Star: draw_shape {shape: "star", center: [200, 200], radius: 80, points: 5, inner_radius: 35, fill: "gold"}
- Line: draw_shape {shape: "line", from: [100, 900], to: [980, 900], stroke: "#94A3B8", stroke_width: 4, stroke_cap: "round", stroke_dash: "dashed"}

## Paths
- Wave: draw_path {points: [[0, 600], [270, 520], [540, 600], [810, 680], [1080, 600]], smooth: true, stroke: "#0EA5E9", stroke_width: 8, fill: "none"}
- Any SVG path: draw_path {svg_path: "M 12 2 L 15 9 L 22 9 L 16.5 13.5 L 18.5 21 L 12 16.5 L 5.5 21 L 7.5 13.5 L 2 9 L 9 9 Z", scale: 10, offset_x: 420, offset_y: 400, fill: "#EF4444"}

## SVG import (best for icons / logos / illustrations)
add_svg {svg: "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='M12 21s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 11c0 5.65-7 10-7 10z' fill='#E11D48'/></svg>", center: [540, 540], width: 300, name: "Heart"}

## Text
- Title: add_text {text: "Summer Sale", x: 540, y: 120, anchor: "top_center", font: "Arial Bold", size: 96, color: "#0F172A", name: "Title"}
- Paragraph in a box: add_text {text: "Long text...", x: 90, y: 300, box_width: 900, size: 28, leading: 40, name: "Body"}
- Style a word: update_text {item: "Title", ranges: [{match: "Sale", color: "#E11D48"}]}
- Fonts: list_resources {kind: "fonts", search: "helvetica"}

## Layout
- Center on the artboard: align_distribute {items: ["Logo"], align: "center", relative_to: "artboard"}
- Row with 24pt gaps: align_distribute {items: ["A", "B", "C"], distribute: "horizontal", spacing: 24} then align_distribute {items: [...], align: "vcenter"}
- Move/resize: transform {items: ["Card"], width: 600, center: [540, 540]}
- Rotate: transform {items: ["Star"], rotate: 15}
- Repeat: item_operation {operation: "duplicate", items: ["Dot"], offset: [40, 0], count: 9}

## Combine & mask
- Union: pathfinder {operation: "unite", items: ["A", "B"]}
- Cut a hole: pathfinder {operation: "minus_front", items: ["Big", "Hole"]}  (the top shape cuts the bottom one)
- Clip a photo to a circle: put the circle above the image, then item_operation {operation: "clipping_mask", items: ["Circle", "Photo"]}

## Check your work
capture_view {}  (whole artboard)  or  capture_view {target: "items", items: ["Title"]}

## Organize
- manage_layers {action: "create", name: "Text"} then item_operation {operation: "move_to_layer", items: [...], layer: "Text"}
- item_operation {operation: "group", items: [...], name: "Header"}

## Save & export
- document_file {action: "save_as", path: "~/Desktop/poster.ai"}
- export {format: "png", path: "~/Desktop/poster.png", scale: 2}
- export {format: "svg", path: "~/Desktop/icons/", artboards: "all"}

## Recover
- undo {} reverts the last change (some tools make several steps: check with capture_view).
- ITEM_NOT_FOUND after grouping/pathfinder/outline: ids change when items are rebuilt. Call list_items again.
`;
