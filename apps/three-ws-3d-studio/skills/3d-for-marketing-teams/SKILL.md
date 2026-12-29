---
name: 3d-for-marketing-teams
description: Use when a marketing or e-commerce team wants product 3D, AR on a product page, turntable videos for ads, or launch visuals from three.ws 3D Studio. Gives the formats and sizes each channel takes and the order to make them in.
---

# 3D for marketing and e-commerce teams

## From product photos to a launch kit

1. Photos: ask for 2 to 6 photos of the product on a plain background (front first, then sides and back). One photo works; more views give a better back side.
2. `get_photo_upload_url` for each attached photo, PUT the bytes, then `create_model` with `photo_urls`, `photo_subject: "product"` and a one-line description of the product.
3. `get_job` until done. Post the viewer and AR links for a quick review before making the rest.
4. Fix what the team points out with `edit_model` ("make the cap matte", "logo side facing front").
5. Then make the kit:
   - `make_turntable` square for Instagram and X feeds, portrait for Stories, Reels and TikTok, landscape for X, YouTube, Slack and Teams;
   - `make_poster` with the formats the campaign needs;
   - `ar_link` for the product page and the "view in your room" button.

## Sizes this studio renders

| Channel | Poster format | Size |
|---|---|---|
| Slack, Teams post | `slack` | 1200x675 |
| X post | `x` | 1600x900 (the widely cited 16:9 size) |
| Instagram feed | `instagram_square`, `instagram_portrait` | 1080x1080, 1080x1350 |
| Stories, Reels | `story` | 1080x1920 |
| Product page hero | `product_page` | 2000x2000 on white |
| Link preview, Open Graph | `link_preview` | 1200x630 |

Turntables: square 720x720, landscape 1280x720, portrait 720x1280, H.264 MP4 at 24 fps, 3 to 8 seconds, plus a GIF. 720p is the resolution X recommends for video and what chat apps play inline.

## AR on a product page

`ar_link` returns:
- `ar_url`: one link that opens Quick Look on iPhone and iPad, Scene Viewer on Android, and the 3D viewer on a computer. Use it in emails, QR codes and chat.
- `product_page_embed`: a `<model-viewer>` snippet with a "View in your space" button. On iOS it converts the GLB for Quick Look on the fly, so no separate USDZ file is needed. Shopify also accepts GLB uploads as product media directly.

## Rules that save a round trip

- A real customer, model or employee cannot be made into a 3D model: use an original character.
- Another company's logo cannot be recreated on request. For the team's own logo, upload a photo of it.
- Product shots for marketplaces usually need a pure white background: use the `product_page` format.
