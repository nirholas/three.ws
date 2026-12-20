# Film brief: "three.ws for Grok"

FILM
One sentence: three.ws gives Grok a 3D studio and a body, and every tool in this release is live today.
Audience: Grok users and builders on X who use Grok for text and code and have not yet seen it make 3D.
Duration: 24 seconds.
Formats: 16:9 (1920x1080) and 9:16 (1080x1920), each composed separately from the same timeline.
Positioning: show what the tools do. Name no other AI company or model.

ASSETS (all real, nothing redrawn)
Logo: public/brand/three-ws-mark.png (the shipped cube mark), on screen from frame 0.
assets/screens/prompt-to-animation.png: integrations/grok/prompt-to-3d-animation/media/screenshot-3-result.png,
  a real run of the open-source app ("a zombie walk", grok-4.7, grok-imagine-video-1.5, MediaPipe Pose).
assets/screens/toolkit-why-blank.png: integrations/grok/three-ws-3d-toolkit/listings/assets/02-why-blank-probe.png,
  real output of the 3D Toolkit's blank-canvas probe from a Grok Build session, 2026-12-19.
assets/screens/grok-hub.png: the live https://three.ws/grok page, captured by src/capture-hub.mjs on
  2026-12-20 (manifest: assets/screens/grok-hub.json, HTTP 200, no page errors).
assets/motion/source-skate.webm: Mixkit stock video #34388 ("Boy skating in a park on a sunny day"), Mixkit Stock Video Free License
  (https://mixkit.co/free-stock-video/boy-skating-in-a-park-on-a-sunny-day-34388/), 8.0 s to 16.4 s, resized to
  1280x720 with no other change. Not committed (Mixkit's User Terms bar making items available on a stock basis);
  src/fetch-motion-source.sh rebuilds it.
assets/motion/avatar-skate.glb: that clip captured by the production Video to Motion service
  (motion.three.ws, create_motion_from_video, quality best, job_wDVXyHd05qD6zBOizdFSWQ, 2026-12-20) and retargeted
  by the same service onto https://three.ws/avatars/studio.glb (retarget_motion, root_motion false,
  job_9WiFrgnnz4YlkEGCDdkuxQ). The reports are beside it: capture-report.json (100% tracked, 0% low-confidence
  frames, 2.2 mm jitter, no warnings) and retarget-report.json (22 bones mapped by name, 15.8 mm/s foot slip).
  The film plays this GLB unedited with three.js; the source video and the 3D clip are set to the same second on
  every frame.
Type and colour: marketing/motion-studio/style-guide.md (Space Grotesk, Inter, JetBrains Mono; the one accent gradient).
Audio: synthesized in src/audio.mjs from src/timeline.js.

ON-SCREEN WORDS, AND THE PAGE THAT MAKES EACH TRUE TODAY
"three.ws for Grok": the eyebrow and title of https://three.ws/grok.
"a zombie walk": the prompt in the real run shown in shot 2 (screenshot-3-result.png).
"Grok films it.": prompt-to-3d-animation README: "Grok plans a shot made for motion capture, Grok Imagine films a person".
"Prompt in. Rigged 3D animation out.": same README: a text prompt becomes a rigged character, downloadable as GLB and BVH.
"Open source · your xAI key": Apache-2.0 LICENSE; README: "You need ... an xAI API key (XAI_API_KEY). Every run is billed to that key."
"Video in. Motion out.": three-ws-video-to-motion README and the MCP server's own instructions ("turns a video of one person moving into 3D animation").
"GLB, BVH and loops. Or put it on your own character.": the service's tools: create_motion_from_video (GLB, BVH), make_loop, retarget_motion.
"motion.three.ws · free · no sign-in": README: "The server is https://motion.three.ws/mcp (Streamable HTTP). It is free, with no account, sign-in or key."
"Eyes for 3D code.": three-ws-3d-toolkit README: "Give coding agents eyes and hands for web 3D."
"npx @three-ws/3d-toolkit": README install line; npm shows @three-ws/3d-toolkit 0.1.1.
"One connector. A 3D studio inside Grok.": three.ws/grok: "three.ws gives Grok one connector", "Give Grok a 3D studio and a body."
"Free account · nothing to pay": three.ws/grok: "FREE ACCOUNT, NOTHING TO PAY"; FAQ "What does it cost? Nothing."
"Give Grok a 3D studio and a body.": the H1 of three.ws/grok.
"three.ws/grok": returns 200.
"Built by three.ws. Not made by xAI.": three.ws/grok FAQ: "Is three.ws made by xAI? No. three.ws is an independent company building on the Grok API."
Clip credit: Mixkit needs no attribution; the film names the clip anyway so nobody mistakes the skater for our own footage.

VISUAL RULES
Follow marketing/motion-studio/style-guide.md. One accent element per beat. No xAI, X or Grok logos anywhere.
Never invent screens or metrics. The only numbers on screen are the ones inside the real screenshots.

DELIVERABLES
shotlist.md, contact sheets in reviews/, out/three-ws-for-grok-16x9.mp4 and -9x16.mp4 with posters, src/, and
the release README (post, thread, claims, before posting).
