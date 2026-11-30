---
name: 3d-classic
description: 3D looks in Illustrator - the 3D and Materials / 3D (Classic) Extrude & Bevel and Revolve effects, plus scriptable faux-3D (stacked extrusions, isometric projection with transform matrices, long shadows). Use for extruded type, isometric illustrations, retro 3D lettering.
---

# 3D in Illustrator

Two families. Pick with the user:

| Want | Use |
|---|---|
| Real lighting, materials, rotation in space, editable | **Effect > 3D and Materials > Extrude & Bevel / Revolve / Inflate** (2022+), or **Effect > 3D (Classic)** for the older look with flat shaded faces |
| Flat graphic 3D (retro type, isometric, long shadow), fully vector, AE-friendly | **Faux 3D** built from paths (below), all scriptable |

The 3D effects are applied from the menu (their dialogs are not scriptable reliably). Ask the user to
apply them on the items you prepared, and tell them the settings: e.g. *Extrude & Bevel (Classic):
Position Off-Axis Front, Extrude Depth 50pt, Surface Plastic Shading, Lighting Intensity 100%, Ambient 50%*.
Expand afterwards for AE or print: `item_operation {operation: "expand_appearance"}`.

## Faux extrusion (stacked copies)
Retro 3D type / objects: a stack of offset copies behind the face, darker than it, then united.
1. Outline text first: `item_operation {operation: "outline_text"}` (keep a hidden copy of the live text).
2. run_extendscript (ES3; document coordinates, y up):
```
var face = doc.selection[0];               // the outlined face, selected
var depth = 24, dx = 1, dy = -1;            // 24 steps of 1pt down-right
var copies = [];
for (var i = depth; i >= 1; i--) {
    var c = face.duplicate();
    c.translate(dx * i, dy * i);
    copies.push(c);
}
face.zOrder(ZOrderMethod.BRINGTOFRONT);
return copies.length;
```
3. Select the copies (not the face): `select_items`, then `pathfinder {operation: "unite"}` -> one "Side" shape.
4. Paint the side darker than the face (`set_style`), optionally a vertical gradient for light falloff.
5. Optional outline: offset path on the face + side union (`apply_effect {effect: "offset_path", offset: 3}` then expand).

## Long shadow
Same stack technique with `depth` = the artboard diagonal, at 45 degrees, unite, then paint with a
gradient from the shadow color at 30% opacity to 0%, and clip to the badge/background shape with
`item_operation {operation: "clipping_mask"}`.

## Isometric projection with matrices
Draw each face flat (front-on, square), then project. A reliable method for the TOP face:
rotate 45 degrees, then scale vertically to 57.735%. For left/right faces, use shear + scale:
```
// m = scale(100, 86.602) then shear(30 deg) then rotate(angle); apply to the selected face
function shear(deg) { var m = app.getIdentityMatrix(); m.mValueC = Math.tan(deg * Math.PI / 180); return m; }
var face = doc.selection[0];
var m = app.getScaleMatrix(100, 86.602);
m = app.concatenateMatrix(m, shear(30));
m = app.concatenateMatrix(m, app.getRotationMatrix(-30));
face.transform(m, true, true, true, true, 1, Transformation.CENTER);
```
Sign conventions differ between faces (left: shear -30 / rotate -30 with mirrored order; right: shear 30 /
rotate 30). **Always capture_view after each face** and adjust the signs: the three faces must share edges.
Light: top face lightest, left mid, right darkest (or as the brief says).

## Checks
- capture_view {target: "items"} at each step.
- Name the parts: "Face", "Side", "Shadow"; group them as one object.
