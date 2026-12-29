# Animations

Animations are the motion clips (idle, wave, dance, 114 curated clips plus a CC0 library of 200+ more) that bring three.ws avatars to life. Browse and preview every clip at [three.ws/animations](https://three.ws/animations); this page is the developer reference for how the runtime loads the clips and how agents pick which clip to play.

> For how FBX, GLB, and clip JSON relate — the formats, the conversions, and the full generate→rig→animate→export chain — see **[docs/3d-asset-pipeline.md](3d-asset-pipeline.md)**. This page is the runtime and agent-slot reference.

## How the runtime loads animations

Paths are in [`packages/agent-3d`](../packages/agent-3d/README.md).

1. The page fetches `/animations/manifest.json` on startup
2. `src/animation-manager.js` (`AnimationManager`) loads each clip named in it
3. `src/agent-avatar.js` plays clips by resolving **slots** → clip names via `src/runtime/animation-slots.js`

## Agent slots

Slots are the fixed vocabulary the agent avatar uses to express emotion and gesture. They resolve to clip names at runtime. Defined in `src/runtime/animation-slots.js`.

Every slot below is previewable on a live avatar at [three.ws/gestures](https://three.ws/gestures), which also builds the override JSON for you.

| Slot | Default clip | Notes |
|---|---|---|
| `idle` | `idle` | Always playing |
| `wave` | `wave` | |
| `nod` | `nod` | |
| `shake` | `xbot-head-shake` | A "no" head shake. The only baked head-shake clip |
| `think` | `think` | |
| `celebrate` | `celebrate` | |
| `concern` | `defeated` | |
| `bow` | `bow` | Dedicated project-authored, anchored 1.8-second bow |
| `point` | `point` | |
| `shrug` | `shrug` | |
| `fidget` | `av-listening-music` | Clean anchored restless loop |
| `dance` | `rumba` | |
| `inspect` | `lookdown` | Reading data, examining a chart |
| `present` | `av-brag-claps` | Showing a result off |
| `sign` | `xbot-agree` | Authorizing a wallet signature |
| `curiosity` | `av-spy` | Looking around, alert |
| `patience` | `av-idle-anim` | Waiting on a long task. A looping slot needs a clean anchored loop |
| `manipulate` | `av-push-block` | Handling a scene object |
| `conjure` | `av-conductor` | Creating something from nothing |

Agents can override individual slots via `meta.edits.animations`:

```json
{ "edits": { "animations": { "dance": "av-offabean-dance", "think": "av-smoking" } } }
```

An override wins over the default; any clip name in the manifest is valid. Unmapped slot names fall through to a clip of the same name, so an agent can point a slot at a clip the platform never wired.

Two ways to write the map, both landing at `meta.edits.animations`:

- **Agent editor, Body tab, Gesture slots.** One row per slot; `Platform default` inherits the platform clip.
- **`PUT /api/agents/:id/animations`** with an `animationSlots` object (owner-authenticated). Keys are validated against `SLOTS`, so a typo is a 400 rather than a gesture that silently never plays; `{}` clears every override. The agent's public manifest then carries the map as `animationSlots`, which is how an `<agent-3d>` embed picks it up.

## Skill animation hints

A skill declares `animationHint` and the avatar plays the matching slot when that skill starts. `resolveHint()` maps a hint to a slot: exact slot names pass through, the namespaced `gesture-*` family aliases onto one, and an unknown hint in a known family falls back to that family so a new `gesture-something` still animates.

| Hint | Slot | Declared by |
|---|---|---|
| `inspect` | `inspect` | read-only lookups |
| `gesture` | `point` | trade and launch actions |
| `curiosity` | `curiosity` | scanning and discovery skills |
| `think` | `think` | reasoning skills |
| `celebrate` | `celebrate` | successful launches and claims |
| `present` | `present` | `present-model` |
| `wave` | `wave` | greetings |
| `nod` | `nod` | acknowledgements |
| `sign` | `sign` | `sign-action` (wallet signature) |
| `patience` | `patience` | long-running work |
| `concern` | `concern` | failure paths |
| `gesture-magic` | `conjure` | `scene-create-object` |
| `gesture-manipulate` | `manipulate` | `scene-update-object` |

The walk state machine keeps a parallel gesture library (`src/animation-state-machine.js` `GESTURES`) for player-driven gestures on `/walk`, with an `upper`/`full` layer per gesture so an avatar can wave or shrug while it keeps walking.

## The /animations gallery

[three.ws/animations](https://three.ws/animations) is the public browse surface over every clip: the curated studio manifest, the full motion library (`GET /api/animations/library`; `total` on that response is the live count, and it grows as more CC0 packs or text-to-motion generations are added), and community-published clips (`GET /api/animations/clips?visibility=public`).

- **Per-clip credit**: every bulk-library card shows its source pack and license next to the category chip, pulled straight from the manifest's `source`/`license` fields. The curated studio manifest carries no such fields, so the gallery classifies those clips by name prefix (Avaturn, Mixamo, three.js examples); a clip whose source is unresolved stays uncredited. See "Licensing" below.
- **Live previews** — one shared WebGL engine serves every card hover and the detail modal: a single renderer + preview avatar; the canvas moves into whichever card is previewing. Nothing 3D loads until the first hover.
- **Deep links**: `?clip=<id>` opens a clip's detail modal directly; `q`, `cat`, `filter`, and `sort` round-trip through the URL so filtered views are shareable. Every one of them is validated against the values the controls can represent, so a hand-edited `?sort=bogus` falls back to `featured` rather than blanking the sort menu, and an arriving `?filter=once` presses the matching segmented button instead of filtering invisibly.
- **Detail modal**: a real dialog. Focus moves into it on open, Tab wraps inside it, Escape closes it and returns focus to the card that opened it. Arrow keys step through the filtered list (except while a slider is focused, which owns its own arrows), and Space toggles playback. The transport row only appears once a clip is actually on the stage, so a preview that fails to load shows the error and its Studio link rather than controls that do nothing.

## Licensing

The curated 114-clip default avatar set (built from Avaturn and Mixamo sources and
the MIT/CC0 three.js example-model clips) ships with the hosted site. Those clips are not in this repo, apart from `bow`, which
is project-authored.

The bulk motion library behind `GET /api/animations/library` is different: it
serves raw clip files. Adobe's Mixamo FAQ permits playback inside a project but not
redistributing the files themselves, so the library publishes CC0-only content:

- **Sources**: Quaternius's Universal Animation Library 2 and Mesh2Motion's
  human base/addon/mocap animation packs, both licensed CC0 1.0 Universal.
- **Provenance per clip**: every manifest entry carries `source` and `license`,
  so the live manifest entry is the licensing record for that clip.
- **Defensive filter**: the endpoint drops any manifest entry with no `license`
  field or whose `source` mentions Mixamo, so only licensed, non-Mixamo entries
  are returned.

## Related

- [Agent Gestures](https://three.ws/gestures): the live slot-and-hint reference, with an override builder
- [Choreography](choreography.md): sequence gesture slots into named, replayable routines, authored at [/choreograph](https://three.ws/choreograph)
- [Sonar](sonar.md): step through these slots by hand, with no camera, at [/sonar](https://three.ws/sonar). The speakers emit an inaudible tone and the microphone reads the Doppler shift of a moving hand off it
- [Give your agent body language](tutorials/animate-your-agent.md): the walkthrough
- [3D asset pipeline](3d-asset-pipeline.md): the full generate, rig, animate, export chain
- [Animation Studio](animation-studio.md): author and preview clips in the browser
- [3D Viewer](viewer.md): how clips play back in the viewer and embeds
- [Clip Director](https://three.ws/docs/clip-director): gesture slots used for trade reaction cards
