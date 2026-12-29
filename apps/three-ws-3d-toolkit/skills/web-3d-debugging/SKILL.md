---
name: web-3d-debugging
description: Decision tree for broken web 3D in three.js or React Three Fiber - blank or black canvas, invisible, tiny, sideways or dark model, z-fighting, low frame rate, memory leaks. Each step names the three.ws 3D Toolkit tool to call.
---

# Debugging web 3D (three.js, React Three Fiber)

Look before you guess. The browser state, the model file, and the code are three separate suspects; the tools below check each one.

## 1. Blank or black canvas

1. Run `screenshot_scene` with `probe: true` on the dev server URL (for example `http://localhost:5173/`). Read the findings top to bottom; the first `error` is usually the cause.
2. Match the finding to the fix:
   - `zero_size_canvas`: the canvas or its parent has no height. R3F `<Canvas>` fills its parent; give the parent a height (`html, body, #root { height: 100% }`).
   - `no_render_calls`: the render loop never started. Use `renderer.setAnimationLoop(...)`, or render after the model loads.
   - `page_errors`: an exception stopped the code before rendering. Fix the first error.
   - `html_instead_of_asset` / `asset_http_error`: the model or texture path is wrong and the dev server answered with `index.html` or a 404. Put assets in `public/` and use absolute paths (`/models/robot.glb`).
   - `camera_inside_object`, `outside_view`, `beyond_far_plane`, `nearer_than_near_plane`, `too_small`: the camera cannot see the model. Frame it from the bounds (step 2), and check the model's scale with `inspect_model`.
   - `no_lights`, `metal_without_env`: lit materials with nothing to light them render black. Add lights or `scene.environment`.
   - `texture_not_loaded`, `cors`: fix the URL or serve the asset from the same origin.
   - `missing_decoder`: the model is meshopt-, Draco- or KTX2-compressed (often after `optimize_model`) and the loader has no decoder, so it rejected the file. Add the line the finding gives, or take the loader code from `generate_embed`.
   - `still_loading`: the model had not finished loading when the capture was taken. Call again with a larger `max_load_ms` before changing code; if it really takes that long, the file is too heavy (`inspect_model`, then `optimize_model`).
3. Fix the code by writing the change to the file, then run `screenshot_scene` again to confirm. Do not declare it fixed without a new screenshot. If the re-check reports the same error or says the page is unchanged, the edit did not reach the page: read the file again and write the fix.

## 2. Model is invisible, tiny, huge, sideways or in the wrong place

1. `inspect_model` on the file. Check `Bounds`, the scale verdict and `Up axis`.
   - Huge (hundreds of meters) usually means centimeters or millimeters exported as meters. Scale the root, or re-export in meters.
   - Tiny (millimeters) means the reverse.
   - Z-up means it lies on its back in three.js. Re-export with "+Y up", or rotate the root -90° about X.
2. `render_model` to see it from six sides. If the render looks right but your page does not, the problem is in the page (camera, scale, lights): go back to section 1.
3. Frame the camera from the real bounds: `generate_embed` writes the camera position, target and near/far for this model.

## 3. Model is dark, washed out or the wrong color

- `screenshot_scene` probe findings `linear_output`, `color_texture_not_srgb`, `data_texture_srgb` mean a color-space mistake. Textures you load yourself with `TextureLoader` need `texture.colorSpace = THREE.SRGBColorSpace` when they hold color; GLTFLoader sets this for you.
- Metals are black without an environment map. Use `RoomEnvironment` through `PMREMGenerator`, or drei `<Environment>`.
- `render_model` with `mode: "normals"` shows flipped normals (wrong colors on one side). `mode: "uv"` shows missing or stretched UVs.

## 4. Flickering surfaces (z-fighting)

- Probe finding `depth_precision`: the far/near ratio is too large. Raise `camera.near` (0.1 rather than 0.0001) and lower `camera.far`.
- Two coplanar faces in the model: `render_model` with `mode: "wireframe"` shows overlapping geometry. Remove one face, or use `polygonOffset` on a decal material.

## 5. Low frame rate

1. `screenshot_scene` reports `renderer.info`: draw calls, triangles, textures and shader programs per frame.
2. `inspect_model` and `check_budget` with the target platform (`mobile-web`, `desktop-web`, `vr-quest`, ...) list exactly what is over.
3. `optimize_model` fixes most of it (join, instancing, simplification, smaller textures) and proves the result looks the same. Over 100 draw calls on mobile is the usual culprit; merge meshes that share a material.
4. In R3F, never call `setState` inside `useFrame`; mutate refs. Use `frameloop="demand"` for scenes that only change on input.

## 6. Memory leaks (GPU memory or `renderer.info.memory` keeps growing)

Every geometry, material, texture and render target you create must be disposed when you drop it:

```js
function disposeObject(root) {
  root.traverse((o) => {
    o.geometry?.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
      m.dispose();
    }
  });
}
// When leaving the page: renderer.setAnimationLoop(null); controls.dispose(); renderer.dispose();
```

R3F disposes objects it created when they unmount. It does not dispose objects you pass in with `<primitive object={...} />`; dispose those yourself, or use `dispose={null}` deliberately when a cached GLTF is shared. Check with `screenshot_scene` before and after navigating: `memory.geometries` and `memory.textures` should return to the same numbers.
