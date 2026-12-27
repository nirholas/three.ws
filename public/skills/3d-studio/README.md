# three.ws 3D Agent Skills

The platform's 3D creation skills, packaged so any agent runtime can load them.
Each folder is a self-contained skill: a `SKILL.md` whose frontmatter says when
to trigger it, and instructions for driving the free 3D tools on
https://three.ws/api/mcp-studio.

| Skill | What it does |
| --- | --- |
| [`anatomy`](anatomy/SKILL.md) | Explain how a machine works as an interactive isometric 3D cutaway. |
| [`create-3d-avatar`](create-3d-avatar/SKILL.md) | Turn a text prompt (or reference image) into a rigged, animation-ready 3D avatar (GLB). |
| [`dance-video-to-avatars`](dance-video-to-avatars/SKILL.md) | Turn a video of one to four people into 3D character animation, one avatar per person, with files to download (MP4, GLB, BVH, FBX). |
| [`design-a-3d-character`](design-a-3d-character/SKILL.md) | Design an original character once and keep it the same character across every three.ws avatar, variant and render. |
| [`embed-three-ws-avatar`](embed-three-ws-avatar/SKILL.md) | Embed a live, animated three.ws 3D avatar in any website with the &lt;agent-3d&gt; web component. |
| [`find-3d-assets`](find-3d-assets/SKILL.md) | Search about 1,300 ready-made 3D assets on three.ws (CC0 props and objects, rigged humanoid characters under the Mixamo licence, motion clips) and get paste-ready code or a downloaded file. |
| [`generate-3d-model`](generate-3d-model/SKILL.md) | Turn a text prompt into a downloadable, textured 3D model (GLB). |
| [`make-a-2d-sprite-pack`](make-a-2d-sprite-pack/SKILL.md) | Produce an engine-ready 2D sprite pack (transparent PNG atlas plus TexturePacker JSON with measured frame rectangles, one animation per facing direction) from a 3D character or prop, using the three.ws Asset Studio, then verify it with measured checks. |
| [`rig-a-model`](rig-a-model/SKILL.md) | Auto-rig a static 3D GLB model into an animation-ready one. |

## Use them

Download the whole set:

```bash
curl -O https://three.ws/skills/3d-studio/three-ws-3d-skills.zip
```

Or read one directly, no clone required:

```bash
curl https://three.ws/skills/3d-studio/anatomy/SKILL.md
```

Drop a folder into `.claude/skills/` for Claude Code or the Claude apps, upload
the zip on the Skills tab of an OpenAI plugin submission, or point any other
agent runtime at the same files. Nothing here needs a payment: the platform covers
provider cost on the free lanes. Making or rigging a model does need a free three.ws
account, so every model has an owner: create an API key at
https://three.ws/dashboard/api-keys and send it as `Authorization: Bearer <key>`,
or connect with OAuth sign-in. New models are born unlisted until their owner
publishes them.

## Generated, not hand-maintained

This directory is produced by
[`scripts/build-openai-skills-bundle.mjs`](../../../scripts/build-openai-skills-bundle.mjs)
from the canonical pack in [`.agents/skills/`](../../../.agents/skills).
Edit the skill there, then run `npm run build:openai-skills`.
`npm run check:openai-skills` fails if this copy has drifted.

Only skills tagged `3d/creative` and `cross-platform-safe` are published here,
and any skill referencing a tool the studio endpoint does not expose is dropped:
a skill that tells a model to call a tool that is not there is a dead path, not a
feature.
