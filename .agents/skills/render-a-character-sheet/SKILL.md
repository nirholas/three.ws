---
name: render-a-character-sheet
description: Render a character reference sheet (turnaround, pose sheet or expression sheet) from one three.ws 3D character, as a single image plus the individual frames. Use when the user wants a model sheet, turnaround, front/side/back views, a character bible page, a pose sheet, or reference images of their character to hand to an artist, an animator or another AI model, for example "make a turnaround of my avatar", "give me front, side and back views", "a character sheet for my knight". Every panel is rendered from the same GLB, so the views cannot disagree.
when_to_use: A character already exists as a GLB (or will, via design-a-3d-character or create-3d-avatar) and the user wants still reference images of it laid out as a sheet. To design the character or keep it consistent across variants, use design-a-3d-character. For a video or turntable to share, the render_model_video tool alone is enough.
license: MIT
metadata:
  category: 3d/creative
  cross-platform-safe: "true"
  pack: three-ws-skills
---

# Render a character reference sheet

A reference sheet is the identity anchor for everything downstream: artists,
animators and other models read it to keep the character the same. This skill
renders one from a three.ws 3D character.

Adapted from fal-ai-community/skills (MIT, © 2026 fal.ai): the sheet layouts,
the repair rule and the reject criteria come from its `character-sheet` skill.
That skill generates sheets as 2D images; this one renders them from a 3D
model, which changes one rule in your favour (below).

## The one-source rule

fal's sheet guidance has a hard law: render every view in **one generation
call**, because separate image generations cannot share a canon. With a 3D
character the canon is the mesh itself, so the rule becomes:

> **Every panel comes from the same GLB URL and the same render settings.**

Never mix versions (a panel from before a `refine_model` call next to one from
after), never mix sizes or backgrounds, and never "fix" one panel by
regenerating the model: if a view shows a fault, fix the model, then re-render
the whole sheet.

## Inputs

Ask only for what changes the sheet; default the rest and say so.

- **The character:** a public https GLB URL (from `create-3d-avatar`,
  `design-a-3d-character`, or the user's own rigged model).
- **Sheet type:** turnaround (default), pose sheet, expression sheet, or a full
  design page (hero render, turnaround, anchor text and colour swatches).
- **Use:** for a human reader a labelled design page is fine; as a reference
  image for another model, use the clean turnaround with no text, because
  labels and decoration on a reference sheet leak into what the next model
  draws.
- **The anchor text**, if the character was made with `design-a-3d-character`:
  it goes on the design page verbatim.

## Tools

These run on the three.ws 3D suite MCP server (`https://three.ws/mcp/3d`) with
a free account. `look_at_model` also runs on the studio lane.

| Panel or step | Tool | What it gives you |
| --- | --- | --- |
| Turnaround stills as files | `render_model_video` | With the default `engine: "own"`: six stills 60 degrees apart starting at dead front (384 px, dark background) plus an animated PNG turntable, as URLs. |
| Large frames for checking | `look_at_model` | Front, three-quarter, side, back, top or bottom at up to 1024 px, returned as images you can see (not as files). |
| Save for framed renders | `save_avatar` | Stores the GLB as a named avatar and returns the `avatar_id` the next two need. |
| A pose for the pose sheet | `pose_model` | A sentence to a deterministic pose preset id. |
| Framed, posed or expressive stills | `render_avatar_image` | One PNG per call: `scene` full-body, upper-body, portrait or headshot; optional `pose` preset; optional ARKit `expression` map; up to 2048 px; transparent background by default. |

## Workflow

1. **Look first.** Call `look_at_model` with
   `{ "glb_url": "<url>", "views": ["front", "side", "back", "three-quarter"], "size": 768 }`.
   If the model has a fault (unfinished back, fused hands, missing accessory),
   stop and fix the model (`design-a-3d-character`, `critique_model`) before
   rendering a sheet of it.
2. **Render the panels** for the sheet type:
   - **Turnaround:** call `render_model_video` with `{ "glb_url": "<url>" }`
     and keep `structuredContent.stills` (each has `azimuth`, `elevation`,
     `url`). Azimuth 0 is front and 180 is back.
   - **Pose sheet:** call `save_avatar` once, then for each pose call
     `pose_model` with a sentence ("warrior stance", "waving hello",
     "sitting cross-legged") and `render_avatar_image` with
     `{ "avatar_id": "<id>", "scene": "full-body", "pose": "<preset id>", "size": 1024 }`.
     Use the same `scene`, `size` and `bg` for every panel.
   - **Expression sheet:** `render_avatar_image` with `scene: "headshot"` and
     one `expression` map per panel, for example `{ "mouthSmile": 0.7 }` or
     `{ "browInnerUp": 0.8, "jawOpen": 0.3 }`. Expressions only move a face
     that carries ARKit blendshapes, and many generated meshes do not. Look
     at the first two renders: if the faces are identical, tell the user the
     model has no facial blendshapes instead of shipping a sheet of copies.
   - **Design page:** a full-body hero render, the turnaround strip, the
     anchor text, and one swatch per anchor colour.
3. **Compose one image.** Download the panels and tile them in a fixed grid
   with even gutters (ImageMagick `montage`, a short Pillow or sharp script,
   or a static HTML page with a CSS grid that the user can screenshot). Check
   the tool exists before using it; if none does, deliver the frames and the
   HTML layout. Any title or label is typeset by you, not generated, so it
   cannot come out garbled; keep labels off a sheet meant as a model reference.
4. **QC the composed sheet** against the quality bar, at full size.
5. **Write a manifest** (`sheet.json`) next to the sheet: the GLB URL, the
   anchor text, each panel's tool, arguments and source URL, and the grid.

## Downstream use

- As a reference to another three.ws call: the front still is a good
  `reference_image_url` for `refine_model` or an `image_url` for
  `forge_avatar`, which holds the identity harder than text alone.
- As a reference to any other image or video model: scope it in the prompt,
  "use this image only for the character's identity, wardrobe and props",
  so the sheet's layout and background do not bleed into the scene.
- With a text-only tool: paste the anchor where the character first appears,
  in the same words every time.

## Quality bar: reject when

- Panels come from different model versions, sizes, backgrounds or framings.
- A view is missing, duplicated or out of order for the requested layout
  (front, side and back are the minimum for a turnaround).
- The model itself shows a fault in any view (fix the model and re-render the
  whole sheet; never patch one panel).
- An expression sheet whose faces do not change.
- Labels or decoration on a sheet that will be used as a model reference.
- Uneven gutters or panels cropped through the character.

## Output

Report: the sheet image path, each panel's source URL, the GLB URL it was
rendered from, the anchor text verbatim, the manifest path, and any check you
could not run (for example, no compositor available).

Never present an empty or failed render as a panel.
