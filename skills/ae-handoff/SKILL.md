---
name: ae-handoff
description: Prepare Illustrator artwork for animation in After Effects - one element per top-level layer, clean names, artboard = comp size, AE-safe appearance, PDF-compatible save, and the import settings. Use when the user mentions After Effects, motion design, animating, rigging or "prep for AE".
---

# Prepare assets for After Effects

After Effects imports an .ai file **by its top-level layers**: each top-level layer becomes one footage
layer (sublayers and groups are flattened into their top-level parent). So the layer structure *is* the
animation rig. Get it right before anything else.

## 1. Check the document
- `get_document`: color mode must be **RGB** (AE is RGB; CMYK shifts colors). Ask before converting.
- One artboard per composition, **sized like the comp** (1920x1080, 1080x1920, 1080x1350...).
  `manage_artboards {action: "set", artboard: 1, width: 1920, height: 1080}`.
- Artwork outside the artboard is kept by "Retain Layer Sizes", but trimmed by "Document Size". Ask the user which import they use.

## 2. One animatable element per top-level layer
1. `list_items {recursive: true}` to see everything.
2. Decide the rig with the user: what moves independently? (logo mark / wordmark / each word / each
   character limb / background...). Things that move together share a layer.
3. Create one top-level layer per element, top to bottom in stacking order:
   `manage_layers {action: "create", name: "Logo Mark"}` ...
4. Move items: `item_operation {operation: "move_to_layer", items: [...], layer: "Logo Mark"}`.
5. Remove empty layers. No two layers with the same name (AE expressions and ae-mcp address layers by name).
6. Name layers for the animator: `Title`, `Subtitle`, `Arm L`, `Arm R`, `BG`. No "Layer 12", no "<Group>".

Character rigs: split limbs at the joints with a little **overlap** (a round end under the next part)
so rotations don't open gaps. Put each part's pivot (shoulder, elbow) where AE will need the anchor point:
tell the user, or note it with `item_operation {operation: "set_note"}`.

## 3. AE-safe appearance
AE renders the file as PDF content; if the animator will use **Create Shapes from Vector Layer**, only
simple paths survive. For that route:
- Expand live effects and appearance: `item_operation {operation: "expand_appearance"}`.
- Outline strokes that must scale with the shape: `outline_stroke`. Outline text if it won't be retyped in AE: `outline_text`.
- Avoid clipping masks (converted shapes ignore them): pathfinder `crop`/`intersect` instead.
- Gradients become solid fills when converted to shapes: keep gradient layers as footage, or rebuild in AE.
- Blends, meshes, brushes, symbols: expand them.
- Opacity masks and blend modes: set them in AE instead.

For the footage route (no shape conversion) appearance is kept as rendered, but effects that bleed
outside the art (glows, shadows) get clipped with "Retain Layer Sizes" unless there is padding: add a
transparent rectangle (`fill: "none", stroke: "none"`) slightly larger than the effect in that layer.

## 4. Save
- Save as .ai with **PDF compatibility** (document_file save_as does this): AE can't read the file otherwise.
- Keep the .ai next to the AE project or in its `assets/` folder; AE links to it and updates on save.

## 5. Tell the user how to import
File > Import > (the .ai) > **Import As: Composition - Retain Layer Sizes** (each layer gets its own
bounds and a centered anchor point). With ae-mcp: `import_file {path, import_as: "composition"}`.
Then in AE: select the layers > Layer > Create > **Create Shapes from Vector Layer** if they need shape animation.

## Checklist (report it)
- [ ] RGB, artboard = comp size
- [ ] One element per top-level layer, unique clear names, stacking order = AE order
- [ ] No stray items outside layers that should animate together
- [ ] Appearance expanded where shapes will be converted; padding where effects bleed
- [ ] Saved with PDF compatibility
