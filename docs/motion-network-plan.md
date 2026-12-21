# Motion network plan: one home for every animation and pose

Status: plan, nothing below is built yet unless the "Exists today" table says so. Written 2026-12-19.

**The idea.** Every way three.ws makes motion (a video at [motion.three.ws](https://motion.three.ws), a
video at [/video-to-motion](https://three.ws/video-to-motion), a sentence at [/motion](https://three.ws/motion),
hand posing at [/pose](https://three.ws/pose)) should produce the same kind of object: an **animation** that
belongs to someone. It can be published to the gallery, forked, sold, opened in Animation Studio, put on
any avatar, and, later, performed by a 3D likeness of the person in the video. Today these pieces exist but
mostly do not talk to each other.

Read with [video-to-motion.md](video-to-motion.md), [animation-studio.md](animation-studio.md),
[animations.md](animations.md), [motion.md](motion.md), [motion-swap.md](motion-swap.md) and
[marketplace.md](marketplace.md). The hosted service's code is the copy at
[integrations/grok/three-ws-video-to-motion/](../integrations/grok/three-ws-video-to-motion/). Change it in
its own repo, not in the copy (see its `MIRROR.md`).

## Exists today

| Piece | Where | State |
|---|---|---|
| Hosted video to motion, as a remote MCP server (9 tools, signed 24 h file links, preview page) | `motion.three.ws`, `integrations/grok/three-ws-video-to-motion/src/v2m/service/` | Live. Tested from Claude Code on 2026-12-19: one plain request, 51 s, valid GLB and BVH |
| Put a motion on any humanoid GLB or VRM | `retarget_motion` tool (`avatar_url`), `src/v2m/rigs/retarget.py` | Live on motion.three.ws |
| In-browser video to motion, 1 to 4 people, GLB/BVH/FBX/MP4 export | `pages/video-to-motion.html`, `src/video-to-motion.js`, `src/group-mocap/` | Live. Since 2026-12-21 it also films a described move with Grok on the visitor's own xAI key and shows the result in AR (`src/video-to-motion-grok.js`, `src/video-to-motion-ar.js`) |
| Server capture and avatar composited into the footage | `api/motion-swap.js`, `workers/model-video2motion/` | Live |
| Text to animation | `/motion`, `api/motion`, `packages/motion` | Live |
| Animation Studio: pose, keyframe, save, sell | `/pose`, `src/pose-studio.js` and `src/pose-*.js` | Live |
| Animation records | `animation_clips` (clip JSON inline up to 1.5 MB, else R2), `api/animations/clips.js`, `[id].js`, `presign.js` | Live |
| Public animation gallery | `/animations`, `src/animations-gallery.js` (public user clips + built-in + CC0 library) | Live |
| Selling animations | `POST /api/animations/sell`, `GET /api/marketplace/animations`, paid download `GET /api/x402/animation-download` | Live |
| Forks with lineage and royalties | Avatars (`api/avatars/fork.js`, `parent_avatar_id`), agents (`fork_royalty_terms`), Forge models (`forge_refine_lineage`, `remix_royalty_bps`) | Live, but **not for animations** |
| Retarget any clip onto any avatar | `src/animation-retarget.js`, bone map in `src/glb-canonicalize.js` | Live |
| Selfie to avatar likeness | `/create/selfie`, `POST /api/avatars/reconstruct`, `workers/avatar-reconstruction/`, optional body shape via `workers/model-sam3d-body/` | Live, likeness fidelity is the open track |
| Scan to rigged avatar with a likeness-consent step | `/splat-avatar`, `src/splat-avatar/` | Live |
| Design tokens | `public/tokens.css`, [DESIGN-TOKENS.md](../DESIGN-TOKENS.md) | Live |

## Gaps found

1. **motion.three.ws is an island.** Only the tool list on `/grok/3d` (`pages/grok-3d.html`) links to it, and it
   has no link to three.ws accounts. A capture there can only be downloaded, and it is deleted after 24 h.
2. **Its preview page does not look like three.ws.** It ships its own palette (orange accent, gradient logo
   square, blue links, system font) in `src/v2m/service/static/preview.css`. It reads as generic.
3. **Saved /video-to-motion captures never reach the gallery.** `saveToLibrary()`
   (`src/video-to-motion.js`) uploads the GLB and appends it to an agent's `meta.animations`, but
   creates no `animation_clips` row. [video-to-motion.md](video-to-motion.md) says saved captures land in
   `/animations`, which is not true yet.
4. **Animations have no forks or lineage.** `animation_clips` has no parent, source or fork count. The
   studio's "Save as copy" (`src/pose-library.js:165`) records nothing about where the copy came from.
5. **Animations have no licence field.** `animation_clips` has none, so a buyer cannot see what they may do.
6. **Animations cannot be imported by URL.** Only avatars can (`api/avatars/_actions.js`, SSRF-guarded).
7. **/pose cannot open a clip file.** It imports pose JSON only. `?src=` loads a rigged model but does not
   play its animations, and there is no BVH or GLB-clip import (that exists only in the dashboard library,
   `src/dashboard-next/pages/library/animations.js`).
8. **Two skeletons.** motion.three.ws uses VRM-style names rooted at `hips` (`src/v2m/rigs/humanoid.py`).
   three.ws uses Mixamo-style names on its own standard avatar rest pose (`src/pose-rig.js`,
   `src/animation-canonical-rest.js`). The name matcher handles the names, but a v2m clip needs a rest-pose
   conversion before it looks right on a three.ws avatar.
9. **No video to likeness.** Video is used only for motion. The person in the clip is never turned into an
   avatar.
10. **Getting it into Claude is only partly documented.** The README "Connect" section now has the Claude
    Code command, but no Claude Desktop or claude.ai steps. On 2026-12-19 the second Claude Code session of
    the day failed to connect with `429 Too many new
    sessions from your network`. The default is 60 new sessions per IP per minute
    (`V2M_SESSIONS_PER_IP_PER_MIN`, `config.py:90`), and one machine running several Claude sessions, each
    with a health check, could reach it. Since then only `initialize` requests count toward the limit.

## Workstreams

Each workstream can ship on its own. The order in [Phasing](#phasing) is the suggested build order.

### A. Preview page redesign

Goal: the `/m/<id>` page and the landing page look like they belong to three.ws, in a stark, monochrome,
space-industrial direction: black canvas, white type, hairline rules, a mono font for numbers, nothing
decorative.

- Use the three.ws tokens (`--bg-0`, `--ink*`, `--surface-*`, `--stroke*`, white `--accent`) and fonts
  (Space Grotesk display, Inter body, JetBrains Mono numbers). Copy `tokens.css` and the font files into the
  service's `static/` at build time. The page's CSP is `default-src 'none'; style-src 'self'`, and three.ws
  serves fonts without `Access-Control-Allow-Origin`, so loading them from three.ws will not work.
- Remove the orange accent and the gradient logo square; use the real three.ws mark.
- Make the 3D view the hero: full-bleed stage, video as a smaller inset or a split you can drag, transport
  bar along the bottom like `/pose`.
- Show the quality report as instrument readouts (mono numbers, small caps labels), not a plain list.
- Add the actions from workstreams B to E as one row: **Save to three.ws**, **Open in Animation Studio**,
  **Put on my avatar**, **Make a loop**, then the downloads.
- Keep the accessibility the page already has (skip link, 44 px targets, keyboard shortcuts, contrast).
- Must not: use any xAI, Grok, X or SpaceX logo, name, or proprietary typeface, or anything that suggests
  the page is made by or affiliated with them. The "community app" line stays. The direction is a style,
  not anyone's brand.

Done when: a screenshot of `/m/<id>` next to `/pose` reads as the same product, and the Lighthouse
accessibility score does not drop.

### B. Save to three.ws (accounts and import)

Goal: a capture made on motion.three.ws, from the page or by an agent, becomes a permanent
`animation_clips` row owned by a three.ws user.

- **Import endpoint:** `POST /api/animations/import { url, title? }`. It fetches a motion.three.ws signed file
  through the existing SSRF guard (allowlist `motion.three.ws` and its signed `/v1/files/` paths only), runs
  the rest-pose conversion (gap 8), stores the GLB in R2 and creates the row with `source='video-to-motion'`
  and the job's report in `source_meta`. Auth: session or a bearer token with an `animations:write` scope
  (`api/_lib/key-scopes.js`).
- **Page button:** "Save to three.ws" on `/m/<id>` opens `three.ws/animations/import?from=<signed url>`, which
  asks the user to sign in and confirm. No token ever goes to motion.three.ws.
- **Agent path:** a `save_to_three_ws` tool (or a `three_ws_import_url` field in `get_motion_job` results) that
  returns the import link for the user to open. Agents do not hold user tokens.
- **Fix gap 3:** make `saveToLibrary()` in `/video-to-motion` create an `animation_clips` row too, then the
  doc line becomes true.
- **Rest-pose conversion:** one shared function (JS in `src/animation-retarget.js`, or the Python side
  emitting the canonical rest directly) with a round-trip test: v2m clip → three.ws mannequin → BVH matches
  within tolerance.

### C. Gallery, forks and lineage

- Migration on `animation_clips`: `parent_clip_id`, `source` (pose, text, video-to-motion, motion-swap,
  import, fork), `source_meta jsonb`, `fork_count`, `license`.
- `POST /api/animations/fork` and `GET /api/animations/fork?of=<id>`, modelled on `api/avatars/fork.js`.
- "Fork" opens the copy in `/pose`. "Save as copy" becomes a fork.
- `/animations` cards show the source badge (From video, From text, Hand-posed), the creator's handle and
  "forked from @x". The clip page shows the lineage tree.

### D. Selling and licences

- Selling already works (`/api/animations/sell`, x402 download). Add a licence picker on listing: personal,
  commercial, CC0, CC BY. Store it in the new `license` column, and show it on the card and in the download.
- Fork royalties: when a fork of a paid clip sells, the original creator gets a share, reusing the
  `fork_royalty_terms` pattern (or `remix_royalty_bps` from Forge).
- **Rights gate for captured motion** (must ship with selling video captures): before a video capture can be
  made public or sold, the seller confirms they made the video or have the right to use the motion in it.
  Captures from the bundled samples or from third-party clips with share-alike licences (the Wikimedia test
  clips are CC BY-SA) cannot be sold as all-rights-reserved. Keep a takedown path for the person filmed.

### E. Open anything in Animation Studio (/pose)

- `/pose?clip=<animation_clips id or allowed URL>` loads a clip onto the current avatar and puts its keys on
  the timeline. Allowed hosts follow `src/shared/safe-model-url.js`, which already accepts `*.three.ws`.
- Import BVH and GLB animation files in `/pose` (move the `BVHLoader` path from the dashboard library into a
  shared module).
- "Open in Animation Studio" everywhere: motion.three.ws `/m/<id>` (after Save), `/video-to-motion`,
  `/motion` (already exists), `/animations` cards, marketplace listings.

### F. Link the surfaces together

One animation card with the same actions on every surface: **Play on my avatar · Open in Studio · Record in
Scene · Fork · Sell · Embed · Download**. Each page should then link to the others:

| From | Add a link to |
|---|---|
| motion.three.ws landing and `/m/<id>` | three.ws/animations, /pose, /video-to-motion (for 2 to 4 people) |
| /video-to-motion | motion.three.ws (for agents and the API) |
| /animations, marketplace animation tab | "Make your own": /motion, /video-to-motion, /pose |
| /pose | "Start from a video" and "Start from text" |
| docs | this plan, and the hosted service from [video-to-motion.md](video-to-motion.md) |

### G. See the person as a 3D avatar, not a mannequin

In three steps, from easy to hard:

1. **Your avatar by default.** When the viewer is signed in to three.ws, play the capture on their current
   avatar instead of the mannequin (retargeting already exists on both sides).
2. **Body shape from the video.** Fit body proportions (height, limb lengths, build) from the clip with the
   SAM 3D Body worker that selfie reconstruction already uses, so the default character moves with the
   person's proportions. Proportions only, no face.
3. **Likeness from the video.** Pick the sharpest frontal frames from the clip and send them through the
   existing selfie pipeline (`/api/avatars/reconstruct`) to build an avatar of the person, then play the
   motion on it.

Step 3 needs a consent rule before any code: **only the person in the video may make a likeness of
themselves**. That means a signed-in three.ws user, a consent step like the one in `/splat-avatar`, and the
likeness stays private to them by default. It is never offered on a found or third-party clip, and never
through the agent API without the user confirming on three.ws.

### H. Agents and Claude

- README and landing page: Claude Code is in the README
  (`claude mcp add --transport http video-to-motion https://motion.three.ws/mcp`); add Claude Desktop and
  claude.ai custom-connector steps next to Grok and Cursor.
- Raise or reshape the new-session limit (gap 10) so one machine with several Claude sessions does not get
  refused, for example a larger burst per IP with the per-minute budget kept for sustained rates.
- Tool descriptions: when the user says "for a game", suggest or produce the seamless loop
  (`make_loop`) rather than only offering it.
- Keep testing it as a new user from a fresh Claude session: add the server, ask in plain words, check
  every returned link.

## Phasing

**Now** (small, unblocks the rest)
- H: Claude connect docs and the session limit.
- A: preview page redesign.
- B: fix `saveToLibrary()` (gap 3) so /video-to-motion captures reach `/animations`.

**Next** (the network)
- B: import endpoint, rest-pose conversion, Save to three.ws button.
- C: fork and lineage migration and endpoints.
- E: `/pose?clip=` and BVH/GLB import.
- F: cross-links.

**Later** (needs decisions first)
- D: licence picker, fork royalties, rights gate.
- G: avatar by default (step 1), then body shape (step 2), then likeness (step 3) after the consent rule is
  agreed.

## Open decisions for the owner

1. Does motion.three.ws stay a separate free service that hands off to three.ws, or does it become a
   three.ws page backed by the same worker? (This plan assumes it stays separate and hands off.)
2. Who can sell a capture of a person: only the person filmed, or anyone who confirms the rights?
3. Fork royalty share for animations, and whether it is paid the same way as animation sales or like
   agent forks.
4. Is likeness from video (G step 3) in scope at all, and if so only for signed-in users filming themselves?
5. Should the redesigned preview page carry the full three.ws nav, or stay a single focused page with the
   three.ws mark and a link home?
