# three.ws for Grok: the 3D release

An X post, a six-post thread and a 24-second launch film. Together they introduce everything three.ws has built for Grok, all of it live today:

- the Grok connector;
- Video to Motion;
- the 3D Toolkit;
- Prompt to 3D Animation;
- 3D Studio for team chats.

Every link points at the hub, [three.ws/grok](https://three.ws/grok). The copy names no other AI company or model. It shows what the tools do, using real output.

| File | What it is |
|---|---|
| [out/three-ws-for-grok-16x9.mp4](out/three-ws-for-grok-16x9.mp4) | The film, 1920x1080, 30 fps, 24 s, with sound. Attach it to the first post. |
| [out/three-ws-for-grok-9x16.mp4](out/three-ws-for-grok-9x16.mp4) | The same film composed for 9:16 (Reels, Shorts, Stories, X on mobile). |
| `out/*-poster.png` | The end card of each format, for a thumbnail. |
| [brief.md](brief.md) | Every on-screen word and the live page that makes it true. |
| [shotlist.md](shotlist.md) | The six shots, their timing and their sound. |
| [reviews/](reviews/) | Contact sheets from the critique passes. |
| [src/](src/) | The composition and the scripts that render it (see "How the film is made"). |

Nothing has been posted. The owner posts.

## Before posting

1. **Fix the stale Reliability row on three.ws/grok.** The MCP probe has not run since 2026-12-07, because nothing runs crons on the Oracle server yet. Its last recorded result was a failed `initialize`, so the hub now shows "Failed, 13 days ago" for both servers. The endpoints themselves are fine: on 2026-12-20, `initialize` answered 200 and `search_catalog` returned real results on `/api/mcp-grok`. Before traffic arrives, either run the probe (the `/api/status/mcp` writer) from a host cron, or hide the row while it is stale.
2. **Make one model through the connector while signed in**, in Grok Bot or grok.com, from a text prompt. Post 4 says the connector turns text and photos into textured 3D models. The 3D Studio listing screenshots of 2026-12-19 record that text-to-3D and photo-to-3D were degraded on production that day. If a model does not come back, drop "text and photos to textured 3D models" from post 4 and lead with the catalog, rigging and the 3D body instead.
3. Open three.ws/grok on a phone and check that the hero, the connector line and the Copy button look the way they do in the film.
4. Attach the 16:9 film natively to the first post (not as a link) so it autoplays muted in the feed. Use the 9:16 cut for Reels, Shorts and Stories.

## The post

> Give Grok a 3D studio and a body.
>
> New from three.ws, live today:
> - Video to motion capture: free, no sign-in
> - Prompt to rigged 3D animation, open source
> - Eyes for 3D code in Grok Build
> - One connector that brings 3D into Grok
>
> three.ws/grok

## The thread

1. **Video to Motion.** Link a video of one person moving and get back an animated GLB, a BVH and a game-ready loop. It can also put the motion on your own GLB or VRM character. Free, no account, no key. Add `https://motion.three.ws/mcp` to Grok Bot, Grok Build or Cursor.
2. **Prompt to 3D Animation.** Grok plans the shot, Grok Imagine films it, and pose capture puts it on a rig as GLB and BVH. Open source (Apache-2.0), and it runs on your own xAI key: in our runs, a 6 to 8 s clip cost $0.86 to $1.20. github.com/nirholas/prompt-to-3d-animation
3. **3D Toolkit.** An MCP server that gives Grok Build, Cursor or any coding agent eyes for 3D. It renders, inspects, optimizes and converts glTF, and it tells you why a three.js canvas is blank. Runs locally, no account: `npx -y @three-ws/3d-toolkit`
4. **The connector.** One URL adds a 3D studio to Grok: textured 3D models from text and photos, rigging, a catalog of props, characters and motions, and a talking 3D body. In Grok Bot, grok.com, Grok Build, Cursor and the xAI API. Free account. three.ws/grok
5. **3D Studio for teams.** Ask in Slack or Teams and the files land in the thread: a GLB with an AR link, turntables, posters, game-ready LODs, a rigged character, printable STL and 3MF. github.com/nirholas/three-ws-3d-studio
6. All of it, with install steps for every Grok surface: three.ws/grok. three.ws is an independent company building on the Grok API and a member of xAI's Grok for Startups program. Not made by xAI.

Lengths as X counts them (every link and every bare domain, including "three.ws" and "grok.com", counts as 23 characters): the post is 268, the thread posts are 259, 250, 242, 277, 204, 218. All fit the 280 limit. Recount after any edit.

## Claims we can make, and where they come from

| Claim | Source |
|---|---|
| "Give Grok a 3D studio and a body." | H1 of three.ws/grok (captured 2026-12-20: [assets/screens/grok-hub.json](assets/screens/grok-hub.json)) |
| Video to Motion is free, no account, sign-in or key | `integrations/grok/three-ws-video-to-motion/README.md`; live since 2026-12-19 |
| GLB, BVH, loops, retargeting onto your own GLB or VRM | The service's tools: `create_motion_from_video`, `make_loop`, `retarget_motion` |
| The skater's motion in the film is real output | Captured and retargeted by `motion.three.ws` on 2026-12-20; job ids and reports are in [brief.md](brief.md) and `assets/motion/` |
| Grok plans the shot, Grok Imagine films it, pose capture rigs it | `integrations/grok/prompt-to-3d-animation/README.md` |
| $0.86 to $1.20 for a 6 to 8 s clip | Same README, "Cost" (`grok-imagine-video-1.5` billed $0.14 a second) |
| Open source, Apache-2.0 | `LICENSE` in each of the four public repositories |
| The 3D Toolkit renders, inspects, optimizes, converts and explains blank canvases | `integrations/grok/three-ws-3d-toolkit/README.md`; npm `@three-ws/3d-toolkit` 0.1.1 |
| Toolkit runs locally, no account | Same README: stdio MCP server, no sign-in; only `install-browser` downloads Chromium |
| The connector works in Grok Bot, grok.com, Grok Build, Cursor and the xAI API | three.ws/grok, Install tabs |
| Free with a three.ws account; catalog search needs no sign-in | three.ws/grok FAQ "Do I need a three.ws account?" and "What does it cost?" |
| `/api/mcp-grok` is live and answers tool calls | 2026-12-20: `initialize` 200 (`three-ws-3d-studio-free` 1.0.1), 25 tools listed, `search_catalog` returned results |
| Team files land in the Slack or Teams thread | `integrations/grok/grok-bot-3d-studio/README.md` |
| Independent, member of Grok for Startups, not made by xAI | three.ws/grok FAQ "Is three.ws made by xAI?" |

## Claims we cannot make

- That xAI, X or Grok made, endorses or partners with any of this. Say "built on the Grok API" or "for Grok". Never use "official", "partner" or an xAI logo.
- Any usage number. The hub's Live counters showed 0 models and 0 tool calls in the last 24 hours on 2026-12-20, and 122 models over 30 days. Neither number is a launch brag.
- Uptime. The probe is stale (see "Before posting").
- That the team thread in the 3D Studio screenshots is a real customer. Those screenshots say on their face that the chat was simulated and only the files were real.
- Any speed for capture, rigging or generation. The film is rendered frame by frame, so time on screen is not wall-clock time. The one exception: the film's capture job finished within the first 25 s wait on 2026-12-20, but that is one run, so do not quote it.
- That Video to Motion takes a YouTube or web-page link. It needs a direct MP4, MOV or WebM link, or an upload.
- Anything about Photo to Printable Part. It is on hold and its repository is private.
- That Video to Motion retargets onto any GLB. On 2026-12-20, `retarget_motion` rejected `three.ws/avatars/michelle.glb` with `bad_avatar: only the GLB binary buffer is supported`. That file is meshopt-compressed (`EXT_meshopt_compression` adds a second buffer), and so are most of the avatars three.ws ships. Uncompressed GLBs and VRMs work, which is why the film uses `studio.glb`.

## How the film is made

The film uses the pipeline in [marketing/motion-studio](../motion-studio/README.md) and keeps its rule: a frame is a pure function of time. `src/composition.html` lays out the stage. `src/composition.js` exposes `window.__seek(t)`, which:

- positions every element;
- sets the avatar's animation mixer to the frame's second;
- seeks the source video to the same second and waits for that frame.

`src/render.mjs` calls it once per frame in headless Chromium and pipes the screenshots to ffmpeg. `src/audio.mjs` synthesizes the score from the same `src/timeline.js`.

`node src/render.mjs --determinism` renders the frame at 9 s twice, with another frame between, and compares hashes. On 2026-12-20 the two renders were byte-identical.

The screens are real:

- `assets/screens/grok-hub.png` is the live hub, captured by `src/capture-hub.mjs`.
- The Prompt to 3D Animation and 3D Toolkit screens are the shipped listing screenshots of real runs.
- The avatar's motion is a GLB that the production Video to Motion service made from a Mixkit stock clip of a skater kick-pushing. The film plays it unedited, credited on screen and in [brief.md](brief.md).

```bash
marketing/grok-3d-release/src/fetch-motion-source.sh      # assets/motion/source-skate.webm (not committed, see Credits)
node marketing/grok-3d-release/src/capture-hub.mjs        # refresh the hub screenshot
node marketing/grok-3d-release/src/audio.mjs              # out/audio.wav
node marketing/grok-3d-release/src/render.mjs             # both formats with sound, about 10 min each in software WebGL
node marketing/grok-3d-release/src/render.mjs --stills=1,4.4,9.4,15.6,19.6,23.2 --dir=reviews/check
node marketing/grok-3d-release/src/contact-sheet.mjs marketing/grok-3d-release/reviews/check reviews/check.png 3 640
```

### Critique passes

The contact sheets in [reviews/](reviews/) record each pass and the worst defects it fixed:

1. **v1.** The first motion source was the service's own sample, a festival clip with a crowd and a moving camera. Next to it, you could not tell which dancer the avatar copied. The clip was replaced with a single dancer and a locked-off camera, captured live.
2. **v2.** Root motion carried the avatar into the caption. In portrait, the corner stamp sat on top of the caption. Fix: an in-place retarget and re-spaced portrait text.
3. **v3 and v4.** Wide moves crossed into the video panel and the chip. Fix: the body is framed from its whole-clip bounding box, not one pose.
4. **v5.** The toolkit push-in landed on an empty strip of canvas, and the ring cut through text. Fix: the camera now pushes into the probe report, and the ring is fitted to the three error lines.
5. **v6.** The 2-step was floor-work breaking: hands on the floor, legs folded under, spins at 1033 degrees a second. The capture lost the floor contact, so the avatar floated, its legs knotted, and at 10.6 s it lay sideways while the dancer crouched. The clip was replaced with an upright skater kick-pushing toward a tracking camera (capture jitter 2.2 mm against 18.3 mm, no warnings). The shot's window ends on the push, and the end card plays the push once instead of looping the ride.

## Credits

- Skater clip: Mixkit stock video #34388 ("Boy skating in a park on a sunny day", https://mixkit.co/free-stock-video/boy-skating-in-a-park-on-a-sunny-day-34388/), under the Mixkit Stock Video Free License, which allows commercial use and needs no attribution. Its User Terms bar making items available to others on a stock basis, so the raw clip stays out of this public repository. The film uses 8.0 s to 16.4 s at 1280x720, credited on screen anyway. `src/fetch-motion-source.sh` rebuilds it. Its motion was captured and retargeted by three.ws Video to Motion.
- The avatar is `public/avatars/studio.glb`, shipped with three.ws.
