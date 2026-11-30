---
name: shape-gradient
description: Gradients that follow a shape in Illustrator - "shape blend" gradients (stacked scaled copies), gradients on strokes, radial/linear gradient setup, grain overlays, and when to use Freeform gradients or Gradient Mesh. Use for soft 3D-ish shading, glows, organic color transitions, trendy grainy gradients.
---

# Shape gradients

| Want | Use |
|---|---|
| Color follows the outline of any shape (soft glow, pillowy shading) | **Shape blend** (scripted stack, below) |
| Classic linear/radial | `set_style {fill: "linear-gradient(135deg, #FF5F6D, #FFC371)"}` or `radial-gradient(...)` |
| Gradient along a path (neon tube, ribbon) | Gradient on the stroke: `set_style {stroke: "linear-gradient(...)", stroke_width: 12}`; ask the user to switch the stroke gradient to *Apply gradient along stroke* in the Gradient panel (not scriptable) |
| Painterly multi-point color | **Freeform gradient** or **Gradient Mesh** (UI only: Object > Create Gradient Mesh). Prepare the shape, then hand over with instructions |

## Shape blend (scripted)
A stack of copies of the shape, each scaled down toward a focal point and stepping its color from the
outer color to the inner color. Looks like Illustrator's Blend (smooth) between a big and a small copy.
run_extendscript, with the shape selected:
```
var src = doc.selection[0];
var steps = 40;                                // more = smoother
var outer = [30, 27, 75], inner = [255, 149, 102]; // RGB
var minScale = 8;                               // % size of the innermost copy
var focus = [0.5, 0.35];                        // focal point inside the bounds (0..1), here upper middle
var b = src.geometricBounds;                    // [left, top, right, bottom]
var fx = b[0] + (b[2] - b[0]) * focus[0], fy = b[1] + (b[3] - b[1]) * focus[1];
var g = src.layer.groupItems.add(); g.name = "Shape gradient";
for (var i = 0; i <= steps; i++) {
    var t = i / steps, c = new RGBColor();
    c.red = outer[0] + (inner[0] - outer[0]) * t;
    c.green = outer[1] + (inner[1] - outer[1]) * t;
    c.blue = outer[2] + (inner[2] - outer[2]) * t;
    var copy = src.duplicate(g, ElementPlacement.PLACEATEND);
    var s = 100 + (minScale - 100) * t;
    copy.resize(s, s, true, true, true, true, s, Transformation.CENTER);
    var nb = copy.geometricBounds, ncx = (nb[0] + nb[2]) / 2, ncy = (nb[1] + nb[3]) / 2;
    var ocx = (b[0] + b[2]) / 2, ocy = (b[1] + b[3]) / 2;
    copy.translate((fx - ocx) * t, (fy - ocy) * t);  // drift toward the focus
    copy.filled = true; copy.fillColor = c; copy.stroked = false;
}
src.hidden = true;
return g.pageItems.length;
```
(For compound paths/groups set the color on each sub-path; easiest is to unite first.)
Ease: replace `t` by `t * t` (slow start) or `Math.sqrt(t)` for the color step to shape the falloff.
Then optionally clip the stack to the original shape so the outer edge stays crisp.

## Grain (the "grainy gradient" look)
Ask the user to add Effect > Texture > Grain (or a noise texture image) on a layer above the gradient,
blend mode **Overlay** or **Soft Light**, opacity 20-40%: `set_style {items: [...], blend_mode: "overlay", opacity: 30}`.
For a vector-only grain, the halftone skill with a tiny step and random radii works too.

## Checks
capture_view: banding means too few steps (raise to 60-100) or colors too far apart.
For After Effects, a shape blend is many paths: group it and keep it on its own layer.
