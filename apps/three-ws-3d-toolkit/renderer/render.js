// Browser side of the 3d-toolkit renderer. Runs inside headless Chromium on a
// virtual origin; every network request is answered by the Node process, so this
// page never reaches the network directly.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const errors = [];
window.addEventListener('error', (e) => errors.push(String(e.message || e)));
window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason && e.reason.message || e.reason)));

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1;
document.body.appendChild(renderer.domElement);

const pmrem = new THREE.PMREMGenerator(renderer);
// three r183 moved RoomEnvironment 3.5 units down, which puts its big ceiling light straight into
// the reflection of any glossy surface seen from the front. On transmissive models (glass, amber,
// KHR_materials_transmission) that highlight covered what is inside, so a mosquito in amber looked
// like solid amber and a before/after diff could not see it. Keep the room where it was before r183.
const room = new RoomEnvironment();
room.position.y = 0;
const envTexture = pmrem.fromScene(room, 0.04).texture;

const draco = new DRACOLoader().setDecoderPath('/three/examples/jsm/libs/draco/gltf/');
const ktx2 = new KTX2Loader().setTranscoderPath('/three/examples/jsm/libs/basis/').detectSupport(renderer);

const models = new Map(); // id -> { root, clips, scene, mixer }
let current = null;

function makeChecker() {
  const size = 1024, cells = 8, c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const step = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const hue = Math.round((x / cells) * 300);
      const light = (x + y) % 2 === 0 ? 70 : 35;
      g.fillStyle = `hsl(${hue} 70% ${light}%)`;
      g.fillRect(x * step, y * step, step, step);
      g.fillStyle = light > 50 ? '#000' : '#fff';
      g.font = `bold ${Math.round(step / 4)}px sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String.fromCharCode(65 + x) + (cells - y), x * step + step / 2, y * step + step / 2);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false; // glTF UV convention (GLTFLoader also sets flipY = false)
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
let checker = null;

function contrastColor(bg) {
  if (!bg || bg === 'transparent') return '#111111';
  const c = new THREE.Color(bg);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return lum > 0.45 ? '#111111' : '#f5f5f5';
}

function overrideMaterials(root, mode, background) {
  if (mode === 'shaded') return () => {};
  let make;
  if (mode === 'wireframe') {
    const color = contrastColor(background);
    make = () => new THREE.MeshBasicMaterial({ color, wireframe: true });
  } else if (mode === 'normals') {
    make = () => new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
  } else if (mode === 'uv') {
    checker = checker || makeChecker();
    make = () => new THREE.MeshBasicMaterial({ map: checker, side: THREE.DoubleSide });
  } else {
    throw new Error('unknown mode ' + mode);
  }
  const saved = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    saved.push([o, o.material]);
    o.material = Array.isArray(o.material) ? o.material.map(make) : make();
  });
  return () => {
    for (const [o, m] of saved) {
      const tmp = Array.isArray(o.material) ? o.material : [o.material];
      tmp.forEach((x) => x.dispose());
      o.material = m;
    }
  };
}

function boundsOf(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  if (box.isEmpty()) return null;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  return {
    min: box.min.toArray(),
    max: box.max.toArray(),
    center: sphere.center.toArray(),
    radius: sphere.radius,
  };
}

async function load(opts) {
  const id = opts.id || 'default';
  dispose(id);
  const loader = new GLTFLoader().setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(opts.url);
  const scene = new THREE.Scene();
  scene.environment = envTexture;
  const root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
  if (!root) throw new Error('The model has no scene to render.');
  scene.add(root);
  current = { root, clips: gltf.animations || [], scene, mixer: null };
  models.set(id, current);
  const bounds = boundsOf(root);
  return {
    bounds,
    animations: current.clips.map((c) => ({ name: c.name, duration: c.duration })),
    errors: errors.slice(),
  };
}

function applyAnimation(anim) {
  if (!current) return null;
  if (current.mixer) { current.mixer.stopAllAction(); current.mixer = null; }
  if (!anim) return null;
  const clips = current.clips;
  let clip;
  if (typeof anim.index === 'number') clip = clips[anim.index];
  else if (anim.name) clip = THREE.AnimationClip.findByName(clips, anim.name);
  else clip = clips[0] || null; // only a time given: pose the first clip
  if (!clip) throw new Error(`Animation ${JSON.stringify(anim.name ?? anim.index)} not found. Available: ${clips.map((c) => c.name).join(', ') || '(none)'}`);
  const mixer = new THREE.AnimationMixer(current.root);
  mixer.clipAction(clip).play();
  mixer.setTime(Math.min(Math.max(anim.time || 0, 0), clip.duration));
  current.mixer = mixer;
  return { name: clip.name, duration: clip.duration, time: Math.min(anim.time || 0, clip.duration) };
}

function placeCamera(camera, frame, view, aspect) {
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const tanV = Math.tan(vfov / 2);
  const tanH = tanV * aspect;
  const az = THREE.MathUtils.degToRad(view.azimuth || 0);
  const el = THREE.MathUtils.degToRad(Math.max(-89.999, Math.min(89.999, view.elevation || 0)));
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
  let up = new THREE.Vector3(0, 1, 0);
  if (Math.abs(view.elevation || 0) > 89) up = new THREE.Vector3(-Math.sin(az), 0, -Math.cos(az)).multiplyScalar(Math.sign(view.elevation));
  const right = new THREE.Vector3().crossVectors(up, dir).normalize();
  up = new THREE.Vector3().crossVectors(dir, right).normalize();
  const min = new THREE.Vector3().fromArray(frame.min || frame.center.map((v) => v - frame.radius));
  const max = new THREE.Vector3().fromArray(frame.max || frame.center.map((v) => v + frame.radius));
  const corners = [];
  for (let i = 0; i < 8; i++) corners.push(new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z));
  // Center the view on the projected extents, then back off until every corner fits.
  let c = new THREE.Vector3().addVectors(min, max).multiplyScalar(0.5);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of corners) {
    const d = p.clone().sub(c);
    const x = d.dot(right), y = d.dot(up);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  c = c.addScaledVector(right, (x0 + x1) / 2).addScaledVector(up, (y0 + y1) / 2);
  let dist = 0;
  for (const p of corners) {
    const d = p.clone().sub(c);
    const z = d.dot(dir);
    dist = Math.max(dist, z + Math.abs(d.dot(right)) / tanH, z + Math.abs(d.dot(up)) / tanV);
  }
  const R = max.distanceTo(min) / 2 || frame.radius || 1;
  dist = Math.max(dist * (view.margin || 1.06), R * 0.05);
  camera.up.copy(up);
  camera.position.copy(c).addScaledVector(dir, dist);
  camera.near = Math.max(dist - R * 1.5, dist / 1000);
  camera.far = dist + R * 1.5;
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  camera.lookAt(c);
  return dist;
}

function setBackground(background) {
  if (!background || background === 'transparent') {
    renderer.setClearColor(0x000000, 0);
  } else {
    renderer.setClearColor(new THREE.Color(background), 1);
  }
}

function label(g, text, x, y) {
  g.font = '600 13px sans-serif';
  const w = g.measureText(text).width + 12;
  g.fillStyle = 'rgba(0,0,0,0.62)';
  g.beginPath();
  if (g.roundRect) g.roundRect(x + 6, y + 6, w, 20, 4);
  else g.rect(x + 6, y + 6, w, 20);
  g.fill();
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(text, x + 12, y + 16);
}

function views(opts) {
  if (opts.id) current = models.get(opts.id) || null;
  if (!current) throw new Error('No model loaded.');
  const t0 = performance.now();
  const { width, height, mode = 'shaded', background = '#dfe2e6' } = opts;
  const animation = applyAnimation(opts.animation);
  const frame = opts.frame || boundsOf(current.root);
  if (!frame || !(frame.radius > 0)) throw new Error('The model has no visible geometry (empty bounds).');
  renderer.setSize(width, height, false);
  setBackground(background);
  const camera = new THREE.PerspectiveCamera(opts.fov || 30, width / height, 0.01, 1000);
  current.scene.add(camera);
  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(-0.6, 1.0, 0.8);
  camera.add(key);
  key.target.position.set(0, 0, -1);
  camera.add(key.target);
  const restore = overrideMaterials(current.root, mode, background);
  const out = [];
  const cols = opts.columns || Math.min(3, opts.views.length);
  const rows = Math.ceil(opts.views.length / cols);
  let sheet = null, g = null;
  if (opts.sheet !== false) {
    sheet = document.createElement('canvas');
    sheet.width = cols * width;
    sheet.height = rows * height;
    g = sheet.getContext('2d');
  }
  try {
    opts.views.forEach((view, i) => {
      placeCamera(camera, frame, view, width / height);
      renderer.render(current.scene, camera);
      if (opts.returnViews !== false) out.push(renderer.domElement.toDataURL('image/png'));
      if (g) {
        const x = (i % cols) * width, y = Math.floor(i / cols) * height;
        g.drawImage(renderer.domElement, x, y);
        if (opts.labels !== false && view.name) label(g, view.name, x, y);
      }
    });
  } finally {
    restore();
    current.scene.remove(camera);
  }
  return {
    views: out,
    sheet: sheet ? sheet.toDataURL('image/png') : null,
    frame,
    animation,
    ms: Math.round(performance.now() - t0),
    info: { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles },
    errors: errors.slice(),
  };
}

function dispose(id = 'default') {
  const m = models.get(id);
  if (!m) return;
  models.delete(id);
  if (current === m) current = null;
  m.root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) {
      for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) m[k].dispose();
      m.dispose();
    }
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('could not decode image'));
    img.src = src;
  });
}

// Lay images out in a labelled grid: rows of cells, optional column headers and row labels.
async function compose(opts) {
  const { rows, colLabels = [], rowLabels = [], cellWidth, cellHeight, title = '', background = '#ffffff' } = opts;
  const head = colLabels.length ? 28 : 0;
  const titleH = title ? 30 : 0;
  const left = rowLabels.length ? 150 : 0;
  const cols = Math.max(...rows.map((r) => r.length));
  const c = document.createElement('canvas');
  c.width = left + cols * cellWidth;
  c.height = titleH + head + rows.length * cellHeight;
  const g = c.getContext('2d');
  g.fillStyle = background;
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#111';
  g.textBaseline = 'middle';
  if (title) {
    g.font = '600 15px sans-serif';
    g.fillText(title, 10, titleH / 2);
  }
  g.font = '600 13px sans-serif';
  colLabels.forEach((t, i) => g.fillText(t, left + i * cellWidth + 8, titleH + head / 2));
  for (let r = 0; r < rows.length; r++) {
    if (rowLabels[r]) {
      g.fillStyle = '#111';
      g.font = '12px sans-serif';
      String(rowLabels[r]).split('\n').forEach((line, k) => g.fillText(line, 8, titleH + head + r * cellHeight + 18 + k * 16));
    }
    for (let k = 0; k < rows[r].length; k++) {
      if (!rows[r][k]) continue;
      const img = await loadImage(rows[r][k]);
      g.drawImage(img, left + k * cellWidth, titleH + head + r * cellHeight, cellWidth, cellHeight);
    }
  }
  g.strokeStyle = 'rgba(0,0,0,0.15)';
  for (let k = 1; k < cols; k++) {
    g.beginPath();
    g.moveTo(left + k * cellWidth + 0.5, titleH);
    g.lineTo(left + k * cellWidth + 0.5, c.height);
    g.stroke();
  }
  return c.toDataURL('image/png');
}

window.__toolkit = { load, views, dispose, compose, revision: THREE.REVISION, errors };
window.__toolkitReady = true;
