---
name: poster-layout
description: Poster and print layout in Illustrator - formats and bleed, grids and margins, type hierarchy and scale, image/type composition, and print-ready export. Use for posters, flyers, gig posters, editorial covers and any print piece.
---

# Poster layout

## 1. Set up (ask what's missing from the brief)
- Format: A-series in mm (A3 297x420, A2 420x594, A1 594x841), US (18x24in, 24x36in), or the venue's spec.
  `create_document {width: "420mm", height: "594mm", color_mode: "cmyk"}` for print.
- **Bleed 3mm** (5mm for large format): Illustrator's bleed is a document setting (File > Document Setup);
  ask the user to set it, and extend backgrounds/images **3mm past the artboard** on every side anyway.
- Safe margin: keep text >= 10mm (A3/A2) from the trim; 5% of the short side is a good default.

## 2. Grid
- Columns: 6 or 12 on portrait posters (lets you do 1/2, 1/3, 2/3 splits), gutter = 1 line of body text.
- Draw the grid on a locked, non-printing guide layer so it is visible to you and the user:
  `manage_layers {action: "create", name: "Grid"}`, rectangles with `stroke: "#00B3FF", fill: "none"`,
  then lock it. Or ask the user to turn them into guides (View > Guides > Make Guides).
- Align everything to columns: `align_distribute` with exact `spacing`.

## 3. Hierarchy
- One dominant element (headline or image), one secondary, the rest small. Squint test: capture_view
  with `max_size: 256` should still read in that order.
- Type scale: pick a ratio (1.333 perfect fourth, 1.5, 1.618 golden). Body on A2 ~ 14-18pt, info 24-36pt,
  headline 150pt+. Size the headline to the measure: set it, then `transform {width: <columns width>}` after outlining, or iterate font size.
- Tracking: tight for big display type, open (+50..+100) for small caps labels. Leading: 1.0-1.1 for headlines, 1.3-1.5 body.
- Fonts from the brief/profile only; check availability with `list_resources {kind: "fonts", search: "..."}`.

## 4. Composition moves that work
- Big type cropped by the trim (bleed past the edge) - energetic.
- Strong diagonal or a single axis; align info blocks to one vertical line.
- Limited palette (2-3 colors + paper), one accent for the essential info (date/venue).
- Generous negative space; don't fill every corner.

## 5. Production
- Images: placed at >= 300 ppi effective at final size (check `get_item` on placed images); embed or package.
- Black: rich black (C60 M40 Y40 K100) for large areas, 100K for small text. Avoid 4-color small text.
- Outline fonts for the printer if asked (keep a live-text copy on a hidden layer).
- Export PDF: for a print shop ask the user to use File > Save As PDF with [PDF/X-4:2008] + Use Document Bleed
  Settings + Trim Marks. `export {format: "pdf"}` is fine for proofs only (no bleed/marks).
- Proof: `export {format: "png", width: 1600}` and capture_view.
