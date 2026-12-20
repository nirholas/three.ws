// Injected into the page under test before any of its scripts run (Playwright addInitScript).
// It observes; it does not change what the page draws, except forcing preserveDrawingBuffer
// so the canvas can be read back after the frame is presented.
(() => {
  if (window.__threeWs3dToolkitProbe) return;
  const state = {
    contexts: [], // { canvas, gl, lost: false }
    renderers: [], // { renderer, frames, lastScene, lastCamera }
    scenes: [],
    threeRevision: null,
    rafFrames: 0,
    glErrors: [],
    // three.js LoadingManager items (GLTFLoader, TextureLoader, ...) started and not yet ended.
    // GLTFLoader ends its item only after parsing, texture decoding and the page's onLoad callback.
    loading: new Map(), // url -> { count, since }
    managers: new WeakSet(),
  };
  const GL_ERRORS = { 1280: 'INVALID_ENUM', 1281: 'INVALID_VALUE', 1282: 'INVALID_OPERATION', 1285: 'OUT_OF_MEMORY', 1286: 'INVALID_FRAMEBUFFER_OPERATION', 37442: 'CONTEXT_LOST_WEBGL' };

  // 1. Record every WebGL context and keep its drawing buffer readable.
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
      attrs = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true });
      const gl = origGetContext.call(this, type, attrs);
      if (gl && !state.contexts.some((c) => c.gl === gl)) {
        const entry = { canvas: this, gl, type, lost: false };
        state.contexts.push(entry);
        this.addEventListener('webglcontextlost', () => { entry.lost = true; }, false);
      }
      return gl;
    }
    return origGetContext.call(this, type, attrs);
  };

  // 2. three.js announces renderers, scenes and its revision on this hook (WebGLRenderer, Scene, Loader constructors).
  const hook = new EventTarget();
  hook.addEventListener('register', (e) => { state.threeRevision = e.detail && e.detail.revision; });
  hook.addEventListener('observe', (e) => {
    const o = e.detail;
    if (!o) return;
    if (o.isWebGLRenderer || o.isWebGPURenderer) {
      const rec = { renderer: o, frames: 0, offscreen: 0, lastScene: null, lastCamera: null };
      state.renderers.push(rec);
      const origRender = o.render;
      rec.sig = null;
      rec.sigAt = 0;
      o.render = function (scene, camera) {
        // A render into a render target (PMREMGenerator's cube camera, shadow or reflection passes,
        // an EffectComposer's inner passes) is not a frame on the canvas, and its scene and camera
        // are not the page's: counting it would report PMREM's fov -90 cube camera as the camera.
        if (typeof o.getRenderTarget === 'function' && o.getRenderTarget()) {
          rec.offscreen++;
          return origRender.apply(this, arguments);
        }
        rec.frames++;
        rec.lastScene = scene;
        rec.lastCamera = camera;
        const out = origRender.apply(this, arguments);
        // When what is drawn last changed (draw calls, triangles, geometries, textures): lets the
        // capture wait until a model that finished loading has actually reached the screen.
        try {
          const i = o.info;
          const sig = i && i.render && i.memory ? `${i.render.calls}|${i.render.triangles}|${i.memory.geometries}|${i.memory.textures}` : null;
          if (sig !== rec.sig) { rec.sig = sig; rec.sigAt = performance.now(); }
        } catch { /* info is optional */ }
        return out;
      };
    } else if (o.isScene) {
      state.scenes.push(o);
    } else if (o.manager && typeof o.manager.itemStart === 'function' && !state.managers.has(o.manager)) {
      // A Loader: count its manager's pending items (once per manager).
      const m = o.manager;
      state.managers.add(m);
      const start = m.itemStart, end = m.itemEnd;
      m.itemStart = function (url) {
        const e = state.loading.get(url);
        if (e) e.count++;
        else state.loading.set(url, { count: 1, since: performance.now() });
        return start.apply(this, arguments);
      };
      m.itemEnd = function (url) {
        const e = state.loading.get(url);
        if (e && --e.count <= 0) state.loading.delete(url);
        return end.apply(this, arguments);
      };
    }
  });
  try {
    Object.defineProperty(window, '__THREE_DEVTOOLS__', { value: hook, configurable: true, writable: true });
  } catch { /* page defined it first */ }

  // 3. Count frames and sample gl.getError() after each animation frame (first 600 frames).
  const origRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = function (cb) {
    return origRaf(function (t) {
      try {
        return cb(t);
      } finally {
        state.rafFrames++;
        if (state.rafFrames <= 600 && state.glErrors.length < 30) {
          for (const c of state.contexts) {
            if (c.lost) continue;
            const err = c.gl.getError();
            if (err) state.glErrors.push({ frame: state.rafFrames, error: GL_ERRORS[err] || String(err) });
          }
        }
      }
    });
  };

  function hex(r, g, b) {
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  function pixelStats(canvas) {
    try {
      const w = 64, h = Math.max(1, Math.round(64 * (canvas.height / Math.max(1, canvas.width))));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d');
      g.drawImage(canvas, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data;
      const colors = new Map();
      let transparent = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 8) { transparent++; continue; }
        const k = hex(d[i] >> 3 << 3, d[i + 1] >> 3 << 3, d[i + 2] >> 3 << 3);
        colors.set(k, (colors.get(k) || 0) + 1);
      }
      const px = d.length / 4;
      const top = [...colors.entries()].sort((a, b) => b[1] - a[1])[0];
      return { distinctColors: colors.size, transparentFraction: transparent / px, dominant: top ? top[0] : null, dominantFraction: top ? top[1] / px : 0 };
    } catch (e) {
      return { error: String(e && e.message || e) };
    }
  }

  function pickCanvas(selector) {
    if (selector) return document.querySelector(selector);
    const all = [...document.querySelectorAll('canvas')];
    const withGl = all.filter((c) => state.contexts.some((x) => x.canvas === c));
    const pool = withGl.length ? withGl : all;
    return pool.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] || null;
  }

  // Complete code for an environment map: an agent that had to look up where PMREMGenerator comes
  // from spent its whole turn budget searching (live Grok run, 2026-12-20). It is in three.js core.
  const ENV_FIX = "Give the scene an environment map, which lights every PBR material and is the only thing metals reflect: import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'; then, after the renderer and scene exist: scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; (PMREMGenerator is in three.js core: THREE.PMREMGenerator, or import { PMREMGenerator } from 'three').";
  const LIT = ['isMeshStandardMaterial', 'isMeshPhysicalMaterial', 'isMeshLambertMaterial', 'isMeshPhongMaterial', 'isMeshToonMaterial'];
  const COLOR_SLOTS = ['map', 'emissiveMap', 'sheenColorMap', 'specularColorMap'];
  const DATA_SLOTS = ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'bumpMap', 'displacementMap', 'alphaMap', 'clearcoatNormalMap'];
  const ALL_SLOTS = COLOR_SLOTS.concat(DATA_SLOTS, ['lightMap', 'envMap', 'clearcoatMap', 'clearcoatRoughnessMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap', 'sheenRoughnessMap', 'specularIntensityMap', 'anisotropyMap']);

  function texLoaded(t) {
    if (!t) return true;
    if (t.isRenderTargetTexture || t.isVideoTexture || t.isCanvasTexture || t.isDataTexture || t.isCompressedTexture || t.isDepthTexture || t.isCubeTexture && t.image && t.image.length === 6) return true;
    const img = t.image || (t.source && t.source.data);
    if (!img) return false;
    if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) return img.complete && img.naturalWidth > 0;
    if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) return img.width > 0;
    return true;
  }

  function texName(t) {
    const img = t && (t.image || (t.source && t.source.data));
    return (t && t.name) || (img && img.currentSrc) || (img && img.src) || (t && t.uuid) || '?';
  }

  // The fixed probe set. Each check returns zero or more findings.
  function runProbes(rec, canvas) {
    const findings = [];
    const add = (id, severity, message, fix, detail) => findings.push({ id, severity, message, fix, detail });
    const r = rec && rec.renderer;

    if (canvas) {
      if (canvas.clientWidth === 0 || canvas.clientHeight === 0) {
        add('zero_size_canvas', 'error', `The canvas is ${canvas.clientWidth}x${canvas.clientHeight} CSS pixels: it takes up no space on the page.`, 'Give the canvas container a size. Common causes: a parent with height:auto around a 100%-height canvas (React Three Fiber <Canvas> fills its parent), or html/body/#root without height:100%.');
      } else if (canvas.width === 300 && canvas.height === 150 && (canvas.clientWidth !== 300 || canvas.clientHeight !== 150)) {
        add('default_canvas_size', 'warning', `The drawing buffer is the browser default 300x150 but the canvas is shown at ${canvas.clientWidth}x${canvas.clientHeight}: the picture is stretched and blurry.`, 'Call renderer.setSize(width, height) (and on resize), or let React Three Fiber manage the canvas.');
      }
    }
    const ctx = canvas && state.contexts.find((c) => c.canvas === canvas);
    if (ctx && ctx.lost) add('context_lost', 'error', 'The WebGL context was lost.', 'Usually GPU memory exhaustion or too many WebGL contexts (browsers allow ~16). Dispose old renderers (renderer.dispose(), renderer.forceContextLoss()) and reduce texture sizes.');
    if (!r) return findings;

    if (rec.frames === 0) {
      add('no_render_calls', 'error', rec.offscreen
        ? `A three.js renderer exists but renderer.render() drew only into render targets (${rec.offscreen} off-screen render(s), e.g. PMREMGenerator building an environment map), never onto the canvas.`
        : 'A three.js renderer exists but renderer.render() was never called.', 'Start a render loop (renderer.setAnimationLoop(() => renderer.render(scene, camera))) or call render after the model finishes loading. If the page threw an error, fix that first: the code after it never ran.');
      return findings;
    }
    const scene = rec.lastScene;
    const cam = rec.lastCamera;
    if (!scene || !cam) return findings;
    scene.updateMatrixWorld(true);
    if (cam.parent === null) cam.updateMatrixWorld(true);
    const V = cam.position.constructor;
    const camPos = cam.getWorldPosition(new V());

    const meshes = [];
    let lights = 0, ambientOnly = true, litMaterials = 0, metalNoEnv = 0;
    scene.traverseVisible((o) => {
      if (o.isLight) { lights++; if (!o.isAmbientLight && !o.isHemisphereLight) ambientOnly = false; }
      if ((o.isMesh || o.isPoints || o.isLine) && o.geometry) meshes.push(o);
    });
    const env = scene.environment || null;
    const mats = new Set();
    for (const m of meshes) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x && mats.add(x));
    for (const m of mats) {
      if (LIT.some((k) => m[k])) litMaterials++;
      if ((m.isMeshStandardMaterial || m.isMeshPhysicalMaterial) && m.metalness > 0.7 && !m.envMap && !env) metalNoEnv++;
    }

    if (meshes.length === 0) {
      add('empty_scene', 'error', 'The scene that was rendered has no visible meshes, points or lines.', 'The model may not have been added (scene.add(gltf.scene)), may still be loading, or every object has visible = false. Check the loader callback and the console for load errors.');
    }
    if (litMaterials > 0 && lights === 0 && !env) {
      add('no_lights', 'error', `${litMaterials} lit material(s) (MeshStandardMaterial and similar) but the scene has no lights and no scene.environment: they render black.${metalNoEnv ? ` ${metalNoEnv} of them are metallic, so lights alone would still leave them dark: use the environment map.` : ''}`, `${ENV_FIX} Lights also work for materials that are not metallic: scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2)); const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(3, 5, 2); scene.add(sun); React Three Fiber: drei <Environment preset="city" />, or <ambientLight /> <directionalLight />.`);
    } else if (metalNoEnv > 0) {
      add('metal_without_env', 'warning', `${metalNoEnv} metallic material(s) and no environment map: metals reflect only the environment, so they look black or dark.`, `${ENV_FIX} An HDR through HDRLoader works too. React Three Fiber: drei <Environment preset="city" />.`);
    } else if (litMaterials > 0 && lights > 0 && ambientOnly && !env) {
      add('ambient_only', 'info', 'Only ambient/hemisphere light: the model will look flat (no shading).', 'Add a DirectionalLight or an environment map for form and highlights.');
    }

    // Geometry vs camera.
    const near = cam.near, far = cam.far;
    let visibleInView = 0, beyondFar = 0, nearerThanNear = 0, inside = null, tiny = 0;
    for (const m of meshes) {
      const g = m.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      if (!g.boundingSphere) g.computeBoundingSphere();
      if (!g.boundingBox || !g.boundingSphere || !isFinite(g.boundingSphere.radius)) continue;
      const box = g.boundingBox.clone().applyMatrix4(m.matrixWorld);
      const sph = g.boundingSphere.clone().applyMatrix4(m.matrixWorld);
      const d = sph.center.distanceTo(camPos);
      if (box.containsPoint(camPos) && !m.isPoints && !m.isLine) {
        const mat = Array.isArray(m.material) ? m.material[0] : m.material;
        const isBackdrop = mat && (mat.side === 1 || mat.side === 2) && sph.radius > (far - near) * 0.2;
        if (!isBackdrop) inside = inside || { name: m.name || m.type, radius: sph.radius };
      }
      if (d - sph.radius > far) { beyondFar++; continue; }
      if (d + sph.radius < near) { nearerThanNear++; continue; }
      // Project the 8 corners; count the object as in view if any lands inside the clip volume.
      let any = false, minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let i = 0; i < 8; i++) {
        const p = new V(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam);
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
        if (p.x >= -1 && p.x <= 1 && p.y >= -1 && p.y <= 1 && p.z >= -1 && p.z <= 1) any = true;
      }
      const c = sph.center.clone().project(cam);
      if (c.x >= -1 && c.x <= 1 && c.y >= -1 && c.y <= 1 && c.z >= -1 && c.z <= 1) any = true;
      // A huge object straddling the camera can have no corner in view yet still cover the screen.
      if (!any && minX < -1 && maxX > 1 && minY < -1 && maxY > 1) any = true;
      if (any) {
        visibleInView++;
        const sizePx = Math.max(maxX - minX, maxY - minY) * 0.5 * Math.max(canvas ? canvas.width : 1, canvas ? canvas.height : 1);
        if (sizePx < 3) tiny++;
      }
    }
    if (inside) {
      add('camera_inside_object', 'error', `The camera (at ${[camPos.x, camPos.y, camPos.z].map((v) => +v.toPrecision(3)).join(', ')}) is inside "${inside.name}" (radius ${+inside.radius.toPrecision(3)}). Front faces point away from you, so you see nothing.`, 'Move the camera back: frame it from the bounding box, e.g. const box = new THREE.Box3().setFromObject(model); const r = box.getBoundingSphere(new THREE.Sphere()).radius; camera.position.set(0, r * 0.5, r * 2.5); camera.lookAt(box.getCenter(new THREE.Vector3())). Or use drei <Bounds fit> / <Stage>.');
    }
    if (meshes.length && beyondFar === meshes.length) {
      add('beyond_far_plane', 'error', `Every object is farther than camera.far (${far}).`, 'Increase camera.far (and call camera.updateProjectionMatrix()), or scale the model down — it may be in centimeters (inspect_model reports scale).');
    } else if (beyondFar > 0) {
      add('partly_beyond_far_plane', 'warning', `${beyondFar} object(s) are farther than camera.far (${far}) and are clipped.`, 'Increase camera.far.');
    }
    if (meshes.length && nearerThanNear === meshes.length) {
      add('nearer_than_near_plane', 'error', `Every object is closer than camera.near (${near}).`, 'Lower camera.near or move the camera back. A tiny model (exported in the wrong units) causes this too.');
    }
    if (meshes.length && visibleInView === 0 && beyondFar < meshes.length && nearerThanNear < meshes.length && !inside) {
      add('outside_view', 'error', 'No object is inside the camera view: the camera is looking away from the model.', 'Point the camera at the model (camera.lookAt(center)) and, with OrbitControls, set controls.target to the model center and call controls.update().');
    } else if (visibleInView > 0 && tiny === visibleInView) {
      add('too_small', 'error', 'Objects are in view but smaller than 3 pixels on screen.', 'The model is tiny for this camera (often a units problem, e.g. millimeters read as meters). Scale it up or move the camera closer; inspect_model reports the real size.');
    }
    if (far / Math.max(near, 1e-12) > 1e6) {
      add('depth_precision', 'warning', `camera.far / camera.near = ${(far / near).toExponential(1)}: depth precision is poor, expect z-fighting (flickering surfaces).`, 'Raise camera.near (e.g. 0.1 instead of 0.0001) and lower camera.far to just past the scene; or enable logarithmicDepthBuffer.');
    }

    // Textures.
    const unloaded = [], colorNotSrgb = [], dataSrgb = [];
    for (const m of mats) {
      for (const slot of ALL_SLOTS) {
        const t = m[slot];
        if (!t || !t.isTexture) continue;
        if (!texLoaded(t)) unloaded.push(`${m.name || m.type}.${slot} (${texName(t)})`);
        if (COLOR_SLOTS.includes(slot) && t.colorSpace !== 'srgb' && !t.isRenderTargetTexture && !t.isVideoTexture) colorNotSrgb.push(`${m.name || m.type}.${slot}`);
        if (DATA_SLOTS.includes(slot) && t.colorSpace === 'srgb') dataSrgb.push(`${m.name || m.type}.${slot}`);
      }
    }
    if (unloaded.length) add('texture_not_loaded', 'error', `${unloaded.length} texture(s) never loaded: ${unloaded.slice(0, 8).join(', ')}.`, 'Check the failed requests below for 404s or CORS errors. Wait for the loader callback before rendering. Paths in a .gltf are relative to the .gltf file.');
    if (r.outputColorSpace && r.outputColorSpace !== 'srgb') add('linear_output', 'warning', `renderer.outputColorSpace is "${r.outputColorSpace}", not sRGB: colors will look dark and contrasty.`, 'Remove the override, or set renderer.outputColorSpace = THREE.SRGBColorSpace (the default since r152).');
    if (colorNotSrgb.length) add('color_texture_not_srgb', 'warning', `${colorNotSrgb.length} color texture(s) are not marked sRGB: ${colorNotSrgb.slice(0, 8).join(', ')}. They will look washed out.`, 'For textures loaded with TextureLoader: texture.colorSpace = THREE.SRGBColorSpace. (GLTFLoader sets this for you.)');
    if (dataSrgb.length) add('data_texture_srgb', 'warning', `${dataSrgb.length} non-color texture(s) are marked sRGB: ${dataSrgb.slice(0, 8).join(', ')}. Normals/roughness will be wrong.`, 'Leave normal, roughness, metalness and AO maps at THREE.NoColorSpace.');

    return findings;
  }

  function threeInfo(rec) {
    const r = rec.renderer;
    const info = r.info || {};
    return {
      revision: state.threeRevision,
      frames: rec.frames,
      isWebGPU: !!r.isWebGPURenderer,
      size: r.domElement ? [r.domElement.width, r.domElement.height] : null,
      pixelRatio: r.getPixelRatio ? r.getPixelRatio() : null,
      outputColorSpace: r.outputColorSpace,
      toneMapping: r.toneMapping,
      shadowMap: r.shadowMap ? !!r.shadowMap.enabled : null,
      // renderer.info describes the last render call; with no frame on the canvas that was an off-screen pass.
      render: rec.frames && info.render ? { calls: info.render.calls, triangles: info.render.triangles, points: info.render.points, lines: info.render.lines } : null,
      memory: info.memory ? { geometries: info.memory.geometries, textures: info.memory.textures } : null,
      programs: info.programs ? info.programs.length : null,
      camera: rec.lastCamera ? { type: rec.lastCamera.type, fov: rec.lastCamera.fov, near: rec.lastCamera.near, far: rec.lastCamera.far, position: rec.lastCamera.position && rec.lastCamera.position.toArray().map((v) => +v.toPrecision(4)) } : null,
      sceneObjects: rec.lastScene ? (() => { let n = 0; rec.lastScene.traverse(() => n++); return n; })() : null,
    };
  }

  function babylonInfo() {
    const B = window.BABYLON;
    if (!B) return null;
    const engines = (B.EngineStore && B.EngineStore.Instances) || (B.Engine && B.Engine.Instances) || [];
    return engines.map((e) => ({
      version: B.Engine && B.Engine.Version,
      fps: e.getFps ? Math.round(e.getFps()) : null,
      scenes: (e.scenes || []).map((s) => ({
        meshes: s.meshes ? s.meshes.length : null,
        activeMeshes: s.getActiveMeshes ? s.getActiveMeshes().length : null,
        lights: s.lights ? s.lights.length : null,
        materials: s.materials ? s.materials.length : null,
        textures: s.textures ? s.textures.length : null,
        hasEnvironment: !!s.environmentTexture,
        activeCamera: s.activeCamera ? s.activeCamera.getClassName() : null,
        pbrWithoutLights: s.lights && s.lights.length === 0 && !s.environmentTexture && (s.materials || []).some((m) => m.getClassName && /PBR|Standard/.test(m.getClassName())),
      })),
    }));
  }

  window.__threeWs3dToolkitProbe = {
    state,
    /** Loader items still pending, and how long ago what each renderer draws last changed (ms). */
    settle() {
      const now = performance.now();
      return {
        loading: [...state.loading.entries()].map(([url, e]) => ({ url: String(url).slice(0, 300), ms: Math.round(now - e.since) })),
        renderStableMs: state.renderers.length ? Math.min(...state.renderers.map((r) => (r.frames ? now - r.sigAt : 0))) : null,
      };
    },
    snapshot(opts) {
      const canvas = pickCanvas(opts && opts.selector);
      const rec = state.renderers.find((x) => x.renderer.domElement === canvas) || state.renderers[0] || null;
      let image = null;
      if (canvas && canvas.width > 0 && canvas.height > 0) {
        try { image = canvas.toDataURL('image/png'); } catch { image = null; }
      }
      const canvases = [...document.querySelectorAll('canvas')].map((c) => ({ width: c.width, height: c.height, cssWidth: c.clientWidth, cssHeight: c.clientHeight, webgl: (state.contexts.find((x) => x.canvas === c) || {}).type || null }));
      return {
        image,
        canvas: canvas ? { width: canvas.width, height: canvas.height, cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight, id: canvas.id || null, className: String(canvas.className || '') || null } : null,
        canvases,
        pixels: canvas && canvas.width > 0 && canvas.height > 0 ? pixelStats(canvas) : null,
        three: rec ? threeInfo(rec) : (state.threeRevision ? { revision: state.threeRevision, frames: 0 } : null),
        babylon: babylonInfo(),
        probes: opts && opts.probe ? runProbes(rec, canvas) : [],
        glErrors: state.glErrors.slice(),
        rafFrames: state.rafFrames,
        webglContexts: state.contexts.length,
        lostContexts: state.contexts.filter((c) => c.lost).length,
      };
    },
  };
})();
