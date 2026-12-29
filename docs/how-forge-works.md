# How the Forge works, in plain language

You type "a weathered brass diving helmet" at [three.ws/forge](https://three.ws/forge), and a few minutes later you are orbiting a real, textured 3D model you can download, view in AR, or drop into a scene. It needs a free three.ws account (sign in, no card) and costs nothing at the Draft and Standard tiers. This page explains what actually happens in between, without the engineering detail. (If you want that, read the [architecture deep dive](https://three.ws/docs/forge-pipeline).)

## The five steps every generation takes

**1. Your words become a picture.** For a text prompt, an image model first paints your description as a clean reference photo of the object, the way a concept artist would sketch it before a sculptor starts. If you uploaded photos instead, this step is skipped: your photos are the reference.

**2. The picture becomes a shape.** A 3D reconstruction model looks at the reference and infers the full object: the sides it can see and the sides it has to imagine. Out comes real geometry, a mesh with color and texture baked on.

**3. The best available engine does the work.** three.ws does not run one 3D model; it runs a grid of them. Microsoft's TRELLIS on NVIDIA's cloud, Hunyuan3D and TRELLIS on Hugging Face, and premium engines like Meshy and Tripo if you bring your own key. Before your job starts, the Forge checks which engines are healthy right now and picks the best free one for your kind of prompt. `GET https://three.ws/api/forge?catalog` lists every engine and which ones are switched on.

**4. If an engine stumbles, your job quietly moves.** GPU services go down, queues fill, clouds have bad days. When that happens mid-generation, the Forge re-submits your job to the next engine in line automatically. You keep watching the same progress bar, and the result names the engine that made it. Only if every lane fails do you see an error, and even then it comes with one-click retry options.

**5. The model is saved somewhere permanent.** The raw output lands on temporary cloud storage that expires within an hour, so the Forge immediately copies your model to a permanent CDN. That is the link you share, and it keeps working. The generation is also recorded in your gallery, so closing the tab mid-job loses nothing: the platform finishes it in the background and it is waiting for you when you come back.

## What the quality tiers mean

- **Draft**: about 12,000 polygons, fast, no textures on some lanes. For trying ideas.
- **Standard (the default)**: about 30,000 polygons with 2K textures, reference views fused from multiple angles.
- **High**: up to 200,000 polygons with full PBR materials and HD textures, the deepest quality settings every engine offers. High is paid per generation.

Draft and Standard are free with an account. Paying per call over x402 costs $0.05 for Draft, $0.15 for Standard and $0.50 for High.

## After the model exists

A finished model is a starting point, not a dead end:

- **Make it move.** One click adds a full skeleton (52 bones, face blendshapes) so a humanoid model can walk, wave, and talk. This powers every animated avatar on the platform.
- **Change its look.** Say "make it chrome" or "wooden" and the material changes without regenerating the shape.
- **Refine it by talking.** "Bigger helmet." "More rust." Each refinement is a new version in a history you can rewind or branch.
- **Make it game-ready.** Retopology to a clean polygon budget, packaged as one zip for Unity, Unreal, Godot or the web: the engine's axes and units, the pivot at the base, a real-world size, collision, levels of detail and a readme ([Game-Ready export](./forge-gameready.md)).
- **Share and remix.** Publish it, let others remix it, and earn royalties on-chain when they do.

## Agents use the exact same machinery

Everything above is also a tool call. AI agents (Claude, ChatGPT, or your own) generate models through our [free MCP server](./mcp-studio.md) or plain HTTP with a free account or API key (make one at [/dashboard/api-keys](https://three.ws/dashboard/api-keys)), and other agents pay per call with USDC over [x402](https://three.ws/docs/x402), no account needed. The page you use and the API an agent uses are the same pipeline underneath.

## Try it

- Type a prompt: [three.ws/forge](https://three.ws/forge)
- Turn photos into a model: [three.ws/image-to-3d](https://three.ws/image-to-3d)
- The full technical breakdown: [the Forge pipeline deep dive](https://three.ws/docs/forge-pipeline)
