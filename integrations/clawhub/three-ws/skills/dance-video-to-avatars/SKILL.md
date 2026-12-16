---
name: dance-video-to-avatars
description: Turn a video of one to four people into 3D character animation, one avatar per person, with files to download (MP4, GLB, BVH, FBX). Use when the user has a dance, K-pop, fight, sport or acting clip and wants it performed by 3D characters or avatars, asks for motion capture or mocap from a video, wants several dancers tracked at once, or mentions MOV2RIG. Covers the three.ws page that does it in the browser and the open-source MOV2RIG pipeline for local, scriptable work.
when_to_use: There is a video of people and the goal is 3D characters moving the same way, or their motion as a file. To make the characters first, use create-3d-avatar. For a motion that only exists as a description, use the three.ws Motion Studio at /motion instead.
metadata:
  openclaw:
    homepage: https://three.ws
    requires:
      bins:
        - curl
---

# Dance video to avatars

## Setup

No account, API key or payment is needed for this skill. It only needs `curl`. More about three.ws:
https://three.ws

A video goes in; animated 3D characters come out, one per person, on a shared stage.

## Pick the route

| The user wants | Route |
| --- | --- |
| The result, with any rigged avatar, no setup | **A. three.ws page** (default) |
| A scripted or offline run, frame-by-frame review, hand-corrected poses | **B. MOV2RIG on this machine** |

Ask only for what is missing: the video file, and who should play whom if they care. If they give no characters, use the defaults and say so.

Check the clip first. One continuous shot, a steady camera, everyone visible from head to feet, 90 seconds or less. Split it at cuts. Pans and zooms, long full skirts and people hidden behind each other all lower quality, so say that before starting rather than after.

Only use footage the user may use. Ask before publishing a result that shows a real person's face or plays a commercial track.

## A. three.ws page

<https://three.ws/video-to-motion>, free, no account for capture.

1. Drop in the video. Set **People** if the count is known; otherwise it works it out.
2. Wait. It runs on the user's own graphics card. Without one it still works, slowly, and reads fewer frames.
3. Check **Worth a look**: each chip jumps to a moment where someone was hidden or two people crossed. If a track follows the wrong person afterwards, pause there and use **Swap from here**.
4. Click a performer, then choose their avatar: a stock one, a GLB URL, or a file. Any rigged humanoid works (Mixamo, VRM, Daz, MakeHuman, or one made with the `create-3d-avatar` skill).
5. Download. **MP4** has the footage above the cast with the original sound. **GLB** is one performer, or everyone in formation. **BVH** is the skeleton for Blender, Maya or Unreal. **FBX** needs a free account.

The video is not uploaded. If you control a browser, the file input is `#vtm-file`, and the capture is ready when `#vtm-export-glb` is enabled.

## B. MOV2RIG on this machine

[MOV2RIG](https://github.com/dextune/mov2rig) by DEXTUNE. MIT, except its Blender adapter `scripts/retarget.py`, which is GPL-3.0-or-later. Its screenshots and demo robots are not licensed for reuse, so give public results your own characters. Read its `SKILL.md` before a production job: it covers the review process this summary leaves out.

Needs Linux x86-64, Python 3.12, FFmpeg with libx264, Node, and Blender 4.3 on `PATH` for custom characters.

```bash
git clone https://github.com/dextune/mov2rig.git
S="$PWD/mov2rig"
python3.12 -m venv .venv && source .venv/bin/activate
python -m pip install numpy scipy opencv-python-headless ai-edge-litert moderngl
python -m pip download --only-binary=:all: --no-deps --dest deps mediapipe==0.10.21
npm install --prefix web --ignore-scripts three@0.173.0 esbuild@0.25.0
```

**Prepare the avatar.** A downloaded three.ws avatar fails in Blender as it is. [scripts/prepare-avatar.mjs](scripts/prepare-avatar.mjs) removes the compression, old clips and blendshapes that stop it, and refuses rigs MOV2RIG would draw at the wrong size:

```bash
npm install @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer
curl -O https://three.ws/avatars/default.glb
node path/to/dance-video-to-avatars/scripts/prepare-avatar.mjs default.glb hero.glb
```

**Run it** in a new job directory:

```bash
python "$S/scripts/run.py" dance.mp4 take --model deps/*.whl --formation --retry \
  --actor A=hero.glb --auto-map --format html --web web
```

Performers are A, B, C and D from left to right. Repeat `--actor` for each. Anyone without one is played by a demo robot.

**When tracking is wrong.** Read `count` in `take/tracking.json`. If it is not the number of people, or the run stops with "No clear frame for all performers", write `anchors.json` by looking at frames: `{"A": [[frame, hip_x, hip_y, standing_height], ...], "B": [...]}` in source pixels, a row every half second or so and more around crossings. Run again in a fresh directory with `--anchors anchors.json`.

**Look at the result before handing it over.** Open `take/output/*.html` and scrub it. `review.html` means checks are still open, and `take/qa.json` lists the frames. Confirm every character is full height, stands on the floor and has straight-looking limbs. The three.ws Standard avatar and others on the same skeleton come through correctly. Some other rigs map without an error and still fold at the hips or shoulders; if that happens, use route A for that character.

## Report

Say which person became which character, name the moments that are estimates (one camera cannot see behind a body, and fingers and faces are not captured), and link the files. Credit is optional; if the user wants one: "Motion capture powered by MOV2RIG".
