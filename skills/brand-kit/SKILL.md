---
name: brand-kit
description: Build a brand kit in Illustrator from the brief - color swatches in a named group, logo lockups and variants (primary, horizontal, mono, reversed, icon), clear space, type specimens and a one-page brand sheet. Use when starting a branding project or when the user asks for logo variants, a palette or a style sheet.
---

# Brand kit

Start from the project brief (palette, typography, brand rules) and the artist profile. Ask for what is missing.

## 1. Palette as swatches
- One swatch per brand color, named by role: `manage_swatches {action: "create", name: "Brand / Primary", color: "#E4572E"}`.
  Then use the swatch names as colors everywhere (`fill: "Brand / Primary"`), so changing a swatch recolors the work.
- Print projects: give each color CMYK (and Pantone if the client has it, as a spot: `spot: true`).
- Record the palette in the brief: `project_memory set_brief {brief: {palette: "Primary #E4572E - ..."}}`.

## 2. Logo variants (one artboard each)
`create_document` or `manage_artboards {action: "add"}` with names:
"Primary", "Horizontal", "Stacked", "Icon", "Mono black", "Mono white (on dark)", "Favicon 32".
- Build the master once, duplicate onto each artboard (`item_operation duplicate` + `transform center`).
- Mono versions: `set_style` all parts to one swatch; reversed on a dark background rectangle.
- Small sizes: simplify (remove fine details) for the icon/favicon; check with capture_view at `max_size: 64`.
- Name everything: "Logo / Primary / Mark", "Logo / Primary / Wordmark".

## 3. Clear space & minimum size
- Clear space = height of a defined element (e.g. the x-height or the mark's height): draw it as dashed
  rectangles (`stroke_dash: "dashed"`) on a "Specs" layer.
- Minimum size: note it in the brand sheet (e.g. 24px / 10mm).

## 4. Typography
- Character styles need the DOM: run_extendscript
  `var s = doc.characterStyles.add("H1"); s.characterAttributes.size = 64; s.characterAttributes.textFont = app.textFonts.getByName("Inter-Bold");`
  (font names from `list_resources {kind: "fonts"}` - use the PostScript name it returns).
- Type specimen: headline, subhead, body sample, numerals, with sizes/leading written next to them.

## 5. Brand sheet (one artboard, 1920x1080 or A3 landscape)
Logo + variants thumbnails, palette chips with names/hex/CMYK, type specimen, clear space diagram, do/don't examples.

## 6. Hand off
- `export {format: "svg", artboards: "all", path: ".../logos/"}` and PNG @2x; PDF of the brand sheet.
- Save decisions: `project_memory add_note`.
