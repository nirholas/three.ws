# grok-bot.directory: app listing

To submit: sign in at https://grok-bot.directory (X, GitHub or Google), choose **Submit an app**,
pick **MCP server**, paste the URL and the fields below. The directory connects to the server first (its
`inspectMcpServer` check) and reads the name, description, website and icon the server reports; it lists the app after
its own security scan. Our server passes that check unmodified in local mode (see [build notes](../docs/BUILD-NOTES.md#docker-stack-inspector-checks-load-test)).

| Field | Value |
|---|---|
| MCP server URL | `https://motion.three.ws/mcp` |
| Name (2 to 80 chars) | three.ws Video to Motion |
| Logo (https) | `https://motion.three.ws/static/icon-512.png` |
| Homepage (https) | `https://motion.three.ws/` |
| Sign-in | none (free tier); optional API key for higher limits |

## Description (10 to 2,000 chars; paste as is)

Turn a video of a person moving into 3D animation your team can use. Give it a link to a phone clip, a dance, a
sports move, or a clip Grok Imagine just made, and you get back:

- an animated 3D character (GLB) on one of two bundled characters,
- an animation-only GLB for game engines and BVH motion data,
- a seamless, game-ready loop on request,
- the same motion on your own humanoid GLB or VRM character,
- a preview page that plays the video and the 3D character side by side, with a quality report.

How it works: one person is tracked through the video (pick a person by index when there are several), the 3D
pose is filtered, the feet are planted on a floor to stop sliding, and the body is solved onto a standard
humanoid skeleton. The quality report says how much of the clip was tracked, how shaky it is, how much the feet
slide, and where confidence was low, in plain language.

Good to know:
- Best input: one person, whole body in view, steady camera, plain background, 5 to 10 seconds. Up to 30 s and
  200 MB (MP4, MOV or WebM).
- A 10-second clip takes about a minute (50 s measured) on the free tier's single CPU, plus any queue.
- Single-camera capture is approximate: hidden limbs are guessed, very fast spins can blur, fingers are not
  captured.
- Privacy: input videos are deleted as soon as capture finishes; results are deleted after 24 hours (or right
  away with delete_motion). No account, no tracking. The capture worker has no network access.

Tools: create_motion_from_video, get_motion_job, make_loop, retarget_motion, list_rigs, list_sample_motions,
create_upload_url, cancel_motion_job, delete_motion.

A three.ws app, built to work with Grok Bot. Community app; not made by the Grok Bot team.

## Screenshots

`images/01-preview-side-by-side.png`, `images/02-loop.png`, `images/03-retarget.png`, `images/04-landing.png`
(each 1600 x 1000, taken from the real local stack; see [build notes](../docs/BUILD-NOTES.md#demo)).

## Skills bundled next to the server

The same repository is a Grok Build / Cursor plugin with the `game-animation` skill (how to bring the files into
Unity, Unreal, Godot, three.js and Blender). Once the repository is public, it can also be submitted as a GitHub
plugin repo: `https://github.com/nirholas/three-ws-video-to-motion`.
