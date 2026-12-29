# Generate 3D Models Free on NVIDIA NIM

The free text-to-3D lane in the Forge is **Microsoft TRELLIS**, a GPU model that turns a description into real, textured geometry, and it runs on **NVIDIA NIM**, NVIDIA's inference service for hosted models. There is no engine key, no credits, and no cost to you; you only need a free three.ws account. This tutorial shows what the free lane is and how to pick it deliberately.

**What you'll make:** a 3D model generated for free on the NVIDIA NIM lane, downloaded as a GLB.

**Prerequisites:** a browser and a free three.ws account (the Forge asks you to sign in when you press Generate). No wallet, no code.

---

## What the free NVIDIA lane is

When you type a prompt into the Forge, the path is:

1. **TRELLIS** turns your words into a textured 3D mesh.
2. The mesh is packaged as a **GLB**, the standard 3D file the whole web understands.

The hosted model usually starts without a slow cold start. You never have to select this lane: bring no engine key and it is the first choice for a text prompt. If it is busy or down, the Forge moves your job to another free engine. You can also pick it deliberately, which is the next step.

---

## Step 1: Open the Forge

Go to [three.ws/forge](https://three.ws/forge). You'll land on the **Describe it** tab, which is text-to-3D mode.

Leave the **Engine** selector alone and the Forge picks the free engine for you. To generate on NVIDIA specifically, open the selector and pick **TRELLIS (free)**, the entry whose vendor reads *Microsoft TRELLIS · NVIDIA NIM*. (Bringing your own geometry engine key is a separate thing, covered in [Turn a Text Prompt into a 3D Model](./text-to-3d.md). Skip it here.)

---

## Step 2: Describe one object

Type a single subject and name its material:

```
a glazed ceramic teapot
```

Keep prompts short. TRELLIS reads roughly the first **77 characters**, so a tight description beats a paragraph. Three rules:

1. **One object per prompt.** "a teapot" works; "a teapot on a table by a window" confuses it.
2. **Name the material.** "brushed metal", "worn leather", "glazed ceramic".
3. **No scenery.** You're describing a thing, not a photo, so drop backgrounds and lighting moods.

Want a cookbook? See [Prompt Recipes for 3D Generation](./prompts-for-3d.md).

---

## Step 3: Pick a tier (both are free)

| Tier | What you get | Speed |
|------|-------------|-------|
| **Draft** | Fast, low-poly (~12k triangles) | About 15 s. Generate five, keep the best shape |
| **Standard** | Balanced detail (~30k triangles) | About 20 s. The everyday default |

Those are the live estimates the Forge itself reads, and `GET /api/forge?catalog` returns them per backend and tier if you want the current numbers rather than these.

Both Draft and Standard are free. High tier and photo input are served by other engines, covered in [What's next](#whats-next).

The tier maps to TRELLIS **sampling steps**: more steps, more refinement, more time. Draft runs lean; Standard spends a little longer for cleaner geometry.

---

## Step 4: Generate and inspect

Click **Generate**. Signed out, the Forge asks you to sign in first and brings you straight back. The Forge shows each step while it works.

When it finishes, the model loads in a live viewer:

- **Drag** to rotate, **scroll** to zoom.
- Press **F** for a fullscreen turntable; **Esc** to exit.
- Check the **back and underside**, which is where reconstruction flaws hide.

Then rate it **👍 Keep** or **👎 Discard**. Your verdicts feed the engine picker, so honest ratings make your future generations better.

---

## Step 5: Download or share

- **Download GLB** opens in Blender, three.js, Unity, Unreal, Windows 3D Viewer, and macOS Quick Look.
- **Share** gives a link with a proper preview card.
- Every generation is also saved to **Your creations** at the bottom of the page, tied to your browser.

---

## Didn't get what you wanted?

| What went wrong | What to change |
|-----------------|----------------|
| Right object, wrong style | Add a style word: "low-poly", "realistic", "stylized" |
| Surface looks flat | Name the material, or run the **High** tier for PBR textures |
| Extra junk attached | Your prompt described a scene, so cut it to just the object |
| "Generation limit reached" | The free lane is rate-limited per account (about 60 generations an hour). Wait for the time it shows |
| "The 3D generator is busy right now" | Every free engine is busy, not your quota. It tells you how long to wait; try again after that |

---

## What's next

- **Generate from your photos** → [Turn Photos into a 3D Model](./image-to-3d.md).
- **Run TRELLIS on your own GPU** → [Run Microsoft TRELLIS on your own NVIDIA NIM](./nvidia-nim-self-host.md): self-host the NIM and reconstruct from photos too.
- **Generate from code** → [Generate 3D Models from Code](./generate-3d-api.md): the same engine as a plain HTTP API.
- **Use it as an agent body** → [Build your first agent](./first-agent.md).
