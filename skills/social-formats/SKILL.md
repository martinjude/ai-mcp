---
name: social-formats
description: Social media formats in Illustrator - artboard sizes for Instagram, TikTok, YouTube, LinkedIn, X and Facebook, UI safe zones, multi-format adaptation (one design across sizes) and PNG/JPG export. Use for social posts, stories, reels covers, thumbnails, carousels and ad sets.
---

# Social media formats

## Sizes (px; RGB; 1px = 1pt)
| Format | Size | Notes |
|---|---|---|
| Instagram post (portrait, preferred) | 1080x1350 | 4:5. Grid crops to 3:4 center: keep key info in the middle 1012x1350 |
| Instagram square | 1080x1080 | |
| Instagram / Facebook story, Reels, TikTok | 1080x1920 | 9:16. Safe zone below |
| Carousel | 1080x1350 each | Artboards side by side, artwork may cross artboards for seamless swipes |
| YouTube thumbnail | 1280x720 | Bottom-right corner hidden by the duration badge |
| YouTube banner | 2560x1440 | Safe area 1546x423 centered |
| LinkedIn post | 1200x1200 or 1200x1500 | Link image 1200x627 |
| X (Twitter) post | 1600x900 | 16:9 |
| Facebook post | 1080x1350 | Cover 1640x624 (crop varies) |

## Safe zones (9:16) - approximate, check the brief / current platform UI
- Top ~250px: account name / progress bar. Bottom ~400px (TikTok/Reels ~ 480px): caption, buttons.
- Right ~120px on TikTok/Reels: like/comment buttons.
- Put the guides on a hidden, non-printing layer "Safe zones" (semi-transparent rectangles) so the user can toggle them.

## Multi-format workflow
1. `create_document {width: 1080, height: 1350, artboards: 3, artboard_names: ["Post 4x5", "Story 9x16", "Square"]}`,
   then `manage_artboards {action: "set", ...}` for each size.
2. Design the master (usually 4:5) first; get approval with capture_view.
3. Adapt per artboard: duplicate the master's items onto the other artboard, then **re-lay out** (don't just
   scale): stack vertically for 9:16, tighten for 1:1. Keep type sizes legible on a phone (body >= 32px on 1080w).
4. Name items per format ("Title / Story") so later edits are easy.

## Export
`export {format: "png", path: "~/Desktop/<project>/", artboards: "all"}` (1x is exact pixels).
JPG for photos (`quality: 90`), PNG for flat graphics/text. Name files by format. Keep files < 8MB.

## Checks
capture_view per artboard at `max_size: 512` (phone-size): is the message readable in 1 second?
