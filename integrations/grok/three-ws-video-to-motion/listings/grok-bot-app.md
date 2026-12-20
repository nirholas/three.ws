# grok-bot.directory: app listing

**Submit once.** grok-bot.directory apps and grok-build.directory plugins are one catalog: whatever is submitted on
either site is scanned once and listed on both. A second submission with the same name or repository is refused as
a duplicate, so pick one of the two routes below (or [grok-build.directory](grok-build-directory.md)), not several.

To submit: sign in at https://grok-bot.directory (X, GitHub or Google), open **Submit an app**
(`https://grok-bot.directory/submit?kind=app`) and paste one link into **GitHub repository or MCP server URL**. The
form tells the two apart by itself.

## Route A (recommended): the GitHub repository

Paste `https://github.com/nirholas/three-ws-video-to-motion`. The directory reads the repository the way
grok-build.directory does and lists one app with two parts: the `video-to-motion` remote MCP server (from
`mcp.json` / `.mcp.json`) and the `game-animation` skill (`skills/game-animation/SKILL.md`). Name, description,
logo, homepage, license and keywords come from `.cursor-plugin/plugin.json` and cannot be typed in this form:

| Shown as | Comes from | Value |
|---|---|---|
| Name | `displayName` | three.ws Video to Motion |
| Description | `description` | 212 characters, starts "Turn a video of a person into 3D animation for your game" |
| Logo | `logo` | `assets/logo.png` (512 x 512 PNG, same file as `https://motion.three.ws/static/icon-512.png`) |
| Homepage | `homepage` | `https://motion.three.ws/` |
| License | `license` | Apache-2.0 |

Grok Bot's **Add** button then asks Grok Bot to add the server and save the skill in one message.

## Route B: the MCP server URL only

Paste `https://motion.three.ws/mcp`. The directory connects to the server first (`inspectMcpServer` in
cursor/community-plugins) and prefills the name, description, website and icon the server reports; the app page
lists the server's tools. This route lists the server without the skill. Fields (limits from the form's own
code):

| Field | Value |
|---|---|
| GitHub repository or MCP server URL | `https://motion.three.ws/mcp` |
| Name (2 to 80 characters) | three.ws Video to Motion |
| Description (10 to 2,000 characters) | the text below (1,473 characters) |
| Logo URL (optional, https) | `https://motion.three.ws/static/icon-512.png` |
| Website (optional, https) | `https://motion.three.ws/` |

The server passes the directory's check unmodified: `node tests/e2e/inspect-public.mjs https://motion.three.ws/mcp`
prints `PASS: ok, auth none, 9 tools` (run 2026-12-19 against production). No sign-in or key is needed.

### Description (paste as is)

The directory shows the description as one paragraph (line breaks and list markers are not kept), so it is
written as plain sentences.

```
Turn a video of a person moving into 3D animation. Give it a link to a phone clip, a dance, a sports move, or a clip Grok Imagine just made. You get back an animated 3D character (GLB) on one of two bundled characters, an animation-only GLB for game engines, BVH motion data, a seamless game-ready loop on request, the same motion on your own humanoid GLB or VRM character, and a preview page that plays the video and the 3D character side by side with a quality report.

How it works: one person is tracked through the video (pick a person by index when there are several), the 3D pose is filtered, the feet are planted on a floor to stop sliding, and the body is solved onto a standard humanoid skeleton. The quality report says in plain language how much of the clip was tracked, how shaky it is, how much the feet slide, and where confidence was low.

Best input: one person, whole body in view, steady camera, plain background, 5 to 10 seconds; up to 200 MB (MP4, MOV or WebM); a longer clip is trimmed to its first 30 s with a warning. A 10-second clip takes about a minute on one CPU, plus any queue. Single-camera capture is approximate: hidden limbs are guessed, very fast spins can blur, and fingers are not captured.

Privacy: input videos are deleted as soon as capture finishes, and results after 24 hours (or right away with delete_motion). Free, no account, no tracking. The capture worker has no network access.

A three.ws app, built to work with Grok Bot.
```

## Images

The submit form has no screenshot field; the directory shows the logo only. The screenshots in `images/`
(`01-preview-side-by-side.png`, `02-loop.png`, `03-retarget.png`, `04-landing.png`, each 1600 x 1000) and
`images/demo.mp4` (52 s, 1280 x 800) are for the repository README and for venues that take images.
