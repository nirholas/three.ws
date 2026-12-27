---
name: design-a-3d-character
description: Design an original character once and keep it the same character across every three.ws avatar, variant and render. Use when the user wants a consistent character, mascot or hero rather than one throwaway avatar, for example "design a main character for my game", "make the same character in a winter outfit", "keep her face and hair exactly the same", "turn my character description into a 3D model I can reuse". Writes a reusable identity anchor, generates a rigged avatar from it, checks the result against the anchor from four angles, and fixes drift instead of starting over.
when_to_use: The user cares that a character stays recognisably the same across several outputs (variants, outfits, a reference sheet, a roster, a sprite pack). For one quick avatar with no reuse, use create-3d-avatar. For a turnaround or pose sheet of a character that already exists as a GLB, use render-a-character-sheet.
metadata:
  openclaw:
    homepage: https://three.ws
---

# Design a consistent 3D character

## Setup

No account, API key or payment is needed for this skill. More about three.ws:
https://three.ws

The goal is **consistency**. Write the character's identity down once as an
**anchor**, put that exact text into every generation, and change only the part
of the prompt the user asked to change. Everything else in this skill exists to
keep the anchor stable and to catch the moment a result stops matching it.

Adapted from fal-ai-community/skills (MIT, © 2026 fal.ai): the anchor system,
the consistency ladder and the reject criteria come from its `character-design`
skill, rewritten here for three.ws's own 3D tools.

## What to collect first

Ask only for what changes the identity or the tool path. Default the rest and
say what you defaulted.

- **Character type:** realistic human, stylized, anime, mascot, fantasy, sci-fi.
- **Identity:** age range, build and height impression, face shape, hair
  (colour, length, silhouette), skin tone and marks, signature clothing,
  one signature accessory.
- **Style target:** realistic, stylized PBR, toon, low-poly, chibi.
- **What they need:** one avatar, outfit variants, a reference sheet, a set of
  characters that belong together.
- **References:** a photo, concept art or an earlier three.ws model to match.

## The anchor

Write it before the first generation and show it to the user. It is the
identity contract: every later prompt for this character starts with it,
word for word.

```text
CHARACTER ANCHOR:
[codename], [age range], [build and posture], [face shape], [eye colour],
[hair colour, length, texture and silhouette], [skin tone and marks],
[signature clothing, each item named], [signature accessory or colour accent],
[style target]
```

Then a short variable block for what this one output should show:

```text
VARIANT:
[pose: neutral standing, arms slightly away from the body],
[outfit: unchanged | the requested change], [materials or colour changes, if asked]
```

Two 3D-specific adjustments to the anchor you would write for a 2D image:

1. **Lead with silhouette, proportions, colours and materials.** A generated
   mesh reproduces those reliably. Fine facial detail (eye spacing, lip shape,
   a mole) is at the edge of what a mesh generator resolves, so keep those
   tokens but do not expect them to carry identity on their own.
2. **The pose belongs to rigging, not to the character.** Keep the generation
   pose neutral (standing, arms a little away from the torso, hands open and
   away from the body) so the rig is clean. Poses and motion come afterwards
   from the rig (`rig-a-model`, `create-3d-avatar`).

**Token permanence.** "Copper-red braid" stays "copper-red braid" in every
prompt. Never paraphrase an anchor token between calls ("red hair" is a
different instruction to the generator). If a result drifts, make the anchor
more specific or move up the consistency ladder; do not pile on style words.

### What can change, and what must not

| May change (only when asked) | Must not drift |
| --- | --- |
| Outfit, materials, colour accents | Build and proportions |
| Accessories other than the signature one | Hair silhouette and colour |
| Pose and motion (from the rig) | Face shape and skin tone |
| Style target, if the user asks for a restyle | The signature accessory |

## Tools

All of these run on the free three.ws studio lane with a free account
(sign in with OAuth, or send `Authorization: Bearer <key>` from
`https://three.ws/dashboard/api-keys`; see `connect-three-ws-mcp`).

| Step | Tool | What it does here |
| --- | --- | --- |
| Generate the character | `forge_avatar` | Anchor plus variant as `prompt`, or an approved reference as `image_url`. Returns a rigged GLB. |
| Fast unrigged draft | `text_to_avatar` | Same inputs, mesh only, for exploring the anchor before committing. |
| Check it | `look_at_model` | Renders the GLB from several angles so you can compare it to the anchor. |
| Find specific faults | `critique_model` | Six-angle review that names each fault and the call that fixes it. |
| Change one thing | `refine_model` | Re-generates from the previous version's prompt plus a plain instruction, and keeps a version lineage. |
| Re-rig after a refine | `rig_mesh` | A refined version comes back unrigged; this adds the skeleton again. |
| Collect a slow job | `check_job` | For any call that answered `pending`. |

## Workflow

1. **Write the anchor** from the user's brief and show it. If the brief is
   vague, ask one question about the identity, not about style adjectives.
2. **Explore cheaply (optional).** Call `text_to_avatar` with the anchor to
   see how the generator reads it. Fix the anchor, not the output.
3. **Generate the master.** Call `forge_avatar` with
   `{ "prompt": "<anchor>\n<variant>" }`. With an approved concept image or
   photo, pass `{ "image_url": "<https URL>" }` instead: the upload is a
   stronger identity source than any description.
4. **Check it against the anchor.** Call `look_at_model` with
   `{ "glb_url": "<glbUrl>", "views": ["front", "side", "back", "three-quarter"] }`
   and walk the anchor field by field: build, hair, clothing items, accessory,
   colours. Write down every field that does not match.
5. **Fix the named fault, not the whole character.** For one or two wrong
   fields, call `refine_model` with `glb_url`, `instruction` (the fault, for
   example "the braid should be copper-red, not brown") and
   `parent_prompt` set to the anchor. For several faults or geometry damage
   (fused hands, a melted back), call `critique_model` with the anchor as
   `prompt` and run the fixes it proposes. A refined version is a new,
   unrigged mesh: run `rig_mesh` on the version you approve.
6. **Approve a master** and record it (see Output). Every variant starts from
   this version, never from an earlier draft.
7. **Make variants from the master.** Keep the anchor unchanged and change
   only the variant block, either with `refine_model` on the master's
   `glb_url` (`instruction`: "same character, change only the outfit to a navy
   raincoat over a cream sweater") or with a fresh `forge_avatar` call using
   anchor plus new variant. Check every variant with step 4 before handing it
   over. If a reference still of the master is available (for example from
   `render-a-character-sheet`), pass it to `refine_model` as
   `reference_image_url` to hold the identity harder.

## The consistency ladder

Climb one rung only when the rung below stops holding the identity:

1. Text anchor alone, for exploration.
2. Approved image as `image_url` on `forge_avatar`, for continuity.
3. `refine_model` from the approved master, with the anchor as
   `parent_prompt`, for outfit and material variants.
4. `refine_model` with a still of the master as `reference_image_url`, when
   text-only refinement keeps drifting.

Change one rung per retry and stop after three attempts on the same output:
show the best candidate, say which anchor field still fails, and propose the
next change.

## Quality bar: reject and retry when

- Build, proportions, hair silhouette or skin tone differ from the anchor.
- A named clothing item or the signature accessory is missing or replaced.
- The outfit changed when only materials or colours were requested.
- Two variants of the same character read as different people side by side.
- The style drifts (a toon character comes back photoreal, or the reverse).
- Hands are fused into the torso or each other, or a held prop melted into the
  hand (the anchor's neutral pose exists to prevent this).
- The back of the model is unfinished or a different colour than the anchor.

## Output

Hand back, for the approved master and for each variant:

- the **anchor text, verbatim**, so any later session can reuse it;
- the `glbUrl` (rigged) and its viewer or pose-studio link;
- the exact prompt or instruction that produced it, and which ladder rung;
- the refine lineage, if `refine_model` was used;
- any anchor field that still does not match, named plainly.

Suggest saving the anchor and URLs in a small `character.json` next to the
user's project so the identity survives the conversation.

## Errors

- `sign_in_required` / `401`: connect with OAuth or send an API key, then call
  again.
- `rate_limited` / `busy`: honour `retryAfter` and retry.
- `pending`: collect the result with `check_job`; do not start the job again.
- Generation worked but rigging failed: hand back the unrigged mesh and offer
  `rig_mesh`.

Never report a dead or empty link as success, and never call a variant
"the same character" without having looked at it.
