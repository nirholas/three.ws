# Draft: comment in the three.ws PR #883 thread (owner posts, owner decides when)

Not posted. The owner is waiting for Eric's answer on whether a 3D recipe is welcome before anything is shared.
Post this only after that answer. The demo is a real run (`media/demo.mp4`, recorded live on 2026-12-21).

---

Thanks again for the SDK migration here. Since then I built a cookbook-style example with the Grok API that I'd like to offer to xai-cookbook, if a 3D example fits:

**Prompt to 3D Animation**: type a move ("a victory dance", "a zombie walk"), Grok plans a capture-friendly shot as structured output, Grok Imagine films it, MediaPipe finds the pose in every frame in the browser, and the motion is retargeted onto a rigged character. Grok vision then compares the video and the animation side by side and scores it, with one capped retry. You download an animated GLB and a BVH.

Demo (47 s, a live run): <attach demo.mp4>

It follows the cookbook layout (`typescript/`, `npm run web`, `npm start -- "<move>"`, output under `output/`), uses `@grok/sdk` the way the other TypeScript recipes do, and `uv run catalog/build.py` passes with it added. Happy to open a `[Content]` PR, or to change the scope first if you'd rather it look different.
