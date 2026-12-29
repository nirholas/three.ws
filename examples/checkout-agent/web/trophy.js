// Shows a finished 3D model, or builds and exports the trophy that stands in when modeling fails.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

const METAL = { gold: '#f2b632', silver: '#d4d9e0', bronze: '#b8733a', black: '#22252c' };
const mesh = (geometry, material, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geometry, material); m.position.set(x, y, z); return m; };
const lathe = (points, segments = 64) => new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), segments);
function extrude(points, depth = 0.22, curve) {
  const shape = new THREE.Shape();
  if (curve) curve(shape); else { points.forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y))); shape.closePath(); }
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.06, bevelSegments: 4, curveSegments: 32 });
  g.center(); return g;
}

// Each topper stands on y = 0 and is about 1.5 units tall.
const TOPPER = {
  star: (g, metal) => g.add(mesh(extrude(Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.34 : 0.8, a = Math.PI / 2 + (i * Math.PI) / 5; return [Math.cos(a) * r, Math.sin(a) * r]; })), metal, 0, 0.78)),
  cup(g, metal, accent) {
    g.add(mesh(lathe([[0, 0], [0.34, 0], [0.34, 0.06], [0.1, 0.16], [0.09, 0.42], [0.3, 0.56], [0.52, 0.86], [0.6, 1.4], [0.64, 1.44], [0.56, 1.42], [0.46, 0.9], [0, 0.62]]), metal));
    for (const s of [-1, 1]) { const h = mesh(new THREE.TorusGeometry(0.26, 0.05, 16, 48), metal, s * 0.64, 1.08); h.scale.y = 1.2; g.add(h); }
    g.add(mesh(new THREE.SphereGeometry(0.1, 32, 16), accent, 0, 0.46));
  },
  rocket(g, metal, accent) {
    g.add(mesh(lathe([[0, 0.2], [0.2, 0.2], [0.3, 0.5], [0.31, 0.8], [0.22, 1.2], [0, 1.6]]), metal));
    for (let i = 0; i < 3; i++) { const f = new THREE.Group(); f.add(mesh(extrude([[0, 0], [0.34, -0.3], [0.34, 0.02], [0, 0.42]], 0.02), accent, 0.4, 0.3)); f.rotation.y = (i * Math.PI * 2) / 3; g.add(f); }
    const w = mesh(new THREE.TorusGeometry(0.11, 0.035, 16, 32), accent, 0, 0.9, 0.29); g.add(w);
    g.add(mesh(new THREE.ConeGeometry(0.15, 0.22, 32), accent, 0, 0.1));
  },
  watch(g, metal, accent, dark) {
    g.add(mesh(new RoundedBoxGeometry(0.84, 0.98, 0.26, 8, 0.12), metal, 0, 0.82));
    g.add(mesh(new RoundedBoxGeometry(0.7, 0.84, 0.06, 8, 0.03), dark, 0, 0.82, 0.12));
    g.add(mesh(new THREE.TorusGeometry(0.2, 0.045, 16, 64), accent, 0, 0.82, 0.16));
    for (const [w, x, y, turn] of [[0.1, -0.055, 0.79, -0.8], [0.19, 0.035, 0.82, 0.85]]) { const tick = mesh(new RoundedBoxGeometry(w, 0.035, 0.03, 3, 0.012), accent, x, y, 0.165); tick.rotation.z = turn; g.add(tick); }
    const crown = mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.1, 32), metal, 0.45, 0.98); crown.rotation.z = Math.PI / 2; g.add(crown);
    for (const s of [-1, 1]) { const b = mesh(new RoundedBoxGeometry(0.62, 0.42, 0.1, 6, 0.05), accent, 0, 0.82 + s * 0.6, -0.08); b.rotation.x = s * -0.45; g.add(b); }
  },
  coin(g, metal, accent) {
    const c = mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.16, 96), metal, 0, 0.76); c.rotation.x = Math.PI / 2; g.add(c);
    for (const s of [-1, 1]) { g.add(mesh(new THREE.TorusGeometry(0.6, 0.04, 16, 96), accent, 0, 0.76, s * 0.08)); g.add(mesh(new THREE.OctahedronGeometry(0.24), accent, 0, 0.76, s * 0.06)); }
  },
  heart: (g, _m, accent) => g.add(mesh(extrude(null, 0.3, (s) => { s.moveTo(0, -0.7); s.bezierCurveTo(-1.1, 0.05, -0.75, 0.8, -0.3, 0.72); s.bezierCurveTo(-0.1, 0.68, 0, 0.5, 0, 0.4); s.bezierCurveTo(0, 0.5, 0.1, 0.68, 0.3, 0.72); s.bezierCurveTo(0.75, 0.8, 1.1, 0.05, 0, -0.7); }), accent, 0, 0.78)),
  gem(g, _m, accent) {
    const facet = accent.clone(); facet.flatShading = true; facet.roughness = 0.08;
    g.add(mesh(new THREE.CylinderGeometry(0.4, 0.68, 0.3, 8), facet, 0, 1.2)); const p = mesh(new THREE.ConeGeometry(0.68, 1.02, 8), facet, 0, 0.54); p.rotation.x = Math.PI; g.add(p);
  },
  bolt: (g, _m, accent) => g.add(mesh(extrude([[0.18, 0.8], [-0.46, -0.1], [-0.06, -0.1], [-0.2, -0.8], [0.46, 0.18], [0.06, 0.18]]), accent, 0, 0.84)),
  crown(g, metal, accent) {
    g.add(mesh(lathe([[0.56, 0.1], [0.62, 0.1], [0.62, 0.42], [0.56, 0.42], [0.56, 0.1]]), metal));
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, x = Math.cos(a) * 0.59, z = Math.sin(a) * 0.59; g.add(mesh(new THREE.ConeGeometry(0.2, 0.66, 24), metal, x, 0.72, z)); g.add(mesh(new THREE.SphereGeometry(0.085, 24, 16), accent, x, 1.08, z)); }
  },
  globe(g, metal, accent) {
    g.add(mesh(new THREE.SphereGeometry(0.58, 64, 32), accent, 0, 0.8));
    for (const r of [0, 1, 2]) { const t = mesh(new THREE.TorusGeometry(0.6, 0.025, 12, 96), metal, 0, 0.8); t.rotation.y = (r * Math.PI) / 3; g.add(t); }
    const e = mesh(new THREE.TorusGeometry(0.6, 0.025, 12, 96), metal, 0, 0.8); e.rotation.x = Math.PI / 2; g.add(e);
    g.add(mesh(new THREE.CylinderGeometry(0.12, 0.24, 0.22, 48), metal, 0, 0.11));
  },
};

function plaque(title, engraving) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 384;
  const x = c.getContext('2d'); x.fillStyle = '#17191f'; x.fillRect(0, 0, 1024, 384); x.strokeStyle = '#e8cf8a'; x.lineWidth = 8; x.strokeRect(18, 18, 988, 348);
  x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#f7e6b8';
  const fit = (text, size, weight) => { do x.font = `${weight} ${size}px Georgia, serif`; while (x.measureText(text).width > 900 && (size -= 2) > 20); };
  const lines = []; x.font = '500 50px Georgia, serif';
  for (const word of engraving.split(' ')) { const last = lines.at(-1); if (last !== undefined && x.measureText(`${last} ${word}`).width < 860) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word); }
  fit(title, 84, 700); x.fillText(title, 512, lines[0] ? 118 : 192);
  lines.slice(0, 3).forEach((l, i) => { fit(l, lines.length > 2 ? 42 : 50, 500); x.fillText(l, 512, (lines.length > 2 ? 206 : lines.length > 1 ? 216 : 244) + i * (lines.length > 2 ? 52 : 64)); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

export function buildTrophy(design) {
  const metal = new THREE.MeshStandardMaterial({ color: METAL[design.metal], metalness: 1, roughness: 0.22 });
  const accent = new THREE.MeshStandardMaterial({ color: design.accent, metalness: 0.35, roughness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: '#14161b', metalness: 0.2, roughness: 0.35 });
  const trophy = new THREE.Group(); trophy.name = design.title;
  trophy.add(mesh(new RoundedBoxGeometry(1.7, 0.72, 1.1, 6, 0.05), dark, 0, 0.36));
  const face = new THREE.MeshStandardMaterial({ map: plaque(design.title, design.engraving), metalness: 0.1, roughness: 0.5 });
  trophy.add(mesh(new THREE.PlaneGeometry(1.44, 0.54), face, 0, 0.36, 0.556));
  let y = 0.72;
  for (let i = 0; i < design.tiers; i++) { const r = 0.62 - i * 0.13; trophy.add(mesh(new THREE.CylinderGeometry(r - 0.03, r, 0.16, 64), i % 2 ? accent : metal, 0, y + 0.08)); y += 0.16; }
  const top = new THREE.Group(); TOPPER[design.topper](top, metal, accent, dark); top.position.y = y; trophy.add(top);
  return trophy;
}

function stage(el, object, label, { tall, spin }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
  const scene = new THREE.Scene(); scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const key = new THREE.DirectionalLight('#ffffff', 2.2); key.position.set(3, 5, 4); scene.add(key);
  scene.add(object);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50); camera.position.set(1.6, tall / 2 + 0.75, 6.2);
  const controls = new OrbitControls(camera, renderer.domElement); controls.target.set(0, tall / 2, 0); controls.enablePan = false; controls.enableDamping = true; controls.minDistance = 3.5; controls.maxDistance = 10;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.replaceChildren(renderer.domElement); renderer.domElement.setAttribute('role', 'img'); renderer.domElement.setAttribute('aria-label', label);
  const size = () => { const { clientWidth: w, clientHeight: h } = el; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.fov = w < h ? 40 : 32; camera.updateProjectionMatrix(); };
  new ResizeObserver(size).observe(el); size();
  // Time starts at the first frame, so every piece is first seen from the front.
  let start;
  renderer.setAnimationLoop((now) => { start ??= now; const t = now - start; if (!still) object.rotation.y = spin(t); controls.update(); renderer.render(scene, camera); });
}

// A slow sway rather than a full turn keeps the engraving readable.
export const showTrophy = (el, design) => stage(el, buildTrophy(design), `3D trophy: ${design.title}. ${design.engraving}`, { tall: 2.7, spin: (t) => Math.sin(t / 2400) * 0.55 });

export async function showModel(el, url, title) {
  const { scene: model } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url);
  // Any model is scaled to the same size and stood on the ground in the middle.
  const box = new THREE.Box3().setFromObject(model); const size = box.getSize(new THREE.Vector3()); const middle = box.getCenter(new THREE.Vector3());
  const scale = 2.6 / Math.max(size.x, size.y, size.z, 1e-6);
  model.position.set(-middle.x * scale, -box.min.y * scale, -middle.z * scale); model.scale.multiplyScalar(scale);
  const turn = new THREE.Group(); turn.add(model);
  stage(el, turn, `3D model: ${title}`, { tall: size.y * scale, spin: (t) => Math.max(0, t - 1500) / 3200 });
}

export async function downloadTrophy(design) {
  const data = await new GLTFExporter().parseAsync(buildTrophy(design), { binary: true });
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }));
  a.download = `${design.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trophy'}.glb`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
