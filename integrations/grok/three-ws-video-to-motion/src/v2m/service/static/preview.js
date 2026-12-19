// Preview page: the source video and the 3D character, kept on the same instant.
import * as THREE from './vendor/three/build/three.module.js';
import { GLTFLoader } from './vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from './vendor/three/examples/jsm/controls/OrbitControls.js';

const cfg = JSON.parse(document.getElementById('cfg').textContent);
const { manifest, urls } = cfg;
const $ = (id) => document.getElementById(id);
const video = $('video');
const canvas = $('view');
const fps = manifest.fps;
const duration = manifest.duration_s;
const offset = manifest.video_offset_s || 0;
const frameTime = 1 / fps;

const LABELS = {
  'character.glb': ['Animated character', 'GLB'],
  'avatar.glb': ['Your avatar, animated', 'GLB'],
  'animation.glb': ['Animation only (skeleton)', 'GLB'],
  'motion.bvh': ['Motion data', 'BVH'],
  'report.json': ['Quality report', 'JSON'],
  'thumbnail.png': ['Key poses', 'PNG'],
  'loop.glb': ['Seamless loop, animated character', 'GLB'],
  'loop_animation.glb': ['Seamless loop, animation only', 'GLB'],
  'loop.bvh': ['Seamless loop, motion data', 'BVH'],
};

// ---------------------------------------------------------------- header, downloads, report
$('meta').textContent = `${manifest.kind === 'loop' ? 'Loop' : manifest.kind === 'retarget' ? 'Retargeted motion' : 'Captured motion'} · ` +
  `${duration.toFixed(2)} s at ${Math.round(fps)} fps · ${manifest.rig_title}`;
$('char-caption').textContent = `3D character: ${manifest.rig_title}`;
for (const name of manifest.files) {
  if (!LABELS[name] || !urls[name]) continue;
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = urls[name];
  a.setAttribute('download', '');
  a.innerHTML = `<span></span><small></small>`;
  a.querySelector('span').textContent = name === 'avatar.glb' && manifest.rig !== 'avatar'
    ? `${manifest.rig_title}, animated` : LABELS[name][0];
  a.querySelector('small').textContent = `Download ${LABELS[name][1]}`;
  li.append(a);
  $('downloads').append(li);
}
const rep = manifest.report || {};
const pct = (v) => (v == null ? '–' : `${(100 * v).toFixed(0)}%`);
const rows = [
  ['Person tracked', pct(rep.tracked_share)],
  ['Low-confidence frames', pct(rep.low_confidence_share)],
  ['Jitter', rep.jitter_mm == null ? '–' : `${rep.jitter_mm} mm`],
  ['Foot sliding after lock', rep.foot_slip_mm_s == null ? '–' : `${rep.foot_slip_mm_s} mm/s`],
  ['Feet on the ground', pct(rep.foot_contact_share)],
];
if (rep.loop) rows.push(['Loop seam', `${rep.loop.seam_jump_deg}° (typical step ${rep.loop.typical_frame_step_deg}°)`]);
for (const [k, v] of rows) {
  const dt = document.createElement('dt');
  dt.textContent = k;
  const dd = document.createElement('dd');
  dd.textContent = v;
  $('report').append(dt, dd);
}
for (const w of rep.warnings || []) {
  const li = document.createElement('li');
  li.textContent = w;
  $('warnings').append(li);
}

// ---------------------------------------------------------------- 3D
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0d10);
scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2520, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 2.4);
sun.position.set(2, 4, 3);
scene.add(sun);
const grid = new THREE.GridHelper(20, 40, 0x46505e, 0x262c35);
scene.add(grid);
const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 200);
camera.position.set(0, 1.3, 4.6);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0.95, 0);
controls.enableDamping = true;
controls.update();

let mixer = null;
let action = null;
let hips = null;
let clipDuration = duration;

function resize() {
  const r = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.floor(r.width));
  const h = Math.max(1, Math.floor(r.height));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
resize();

const charName = manifest.character || 'character.glb';
const charUrl = urls[charName];
new GLTFLoader().load(charUrl, (gltf) => {
  const root = gltf.scene;
  scene.add(root);
  root.traverse((o) => {
    if (o.isMesh) o.frustumCulled = false;
    if (!hips && o.isBone && /hips|pelvis/i.test(o.name)) hips = o;
  });
  // size the view to the character
  const box = new THREE.Box3().setFromObject(root);
  const height = Math.max(0.5, box.max.y - box.min.y);
  camera.position.set(0, height * 0.75, height * 2.7);
  controls.target.set(0, height * 0.55, 0);
  controls.update();
  mixer = new THREE.AnimationMixer(root);
  const clip = gltf.animations[0];
  if (clip) {
    clipDuration = clip.duration;
    action = mixer.clipAction(clip);
    action.play();
    action.paused = true;
  }
  ready = true;
  seek(0);
}, undefined, () => { $('meta').textContent = 'The 3D character could not be loaded.'; });

// ---------------------------------------------------------------- clock and sync
let ready = false;
let playing = false;
let t = 0; // motion time in seconds
let last = performance.now();
const hasVideo = Boolean(urls['preview.webm']);
let videoFailed = false;
if (hasVideo) {
  video.addEventListener('error', () => { videoFailed = true; $('novideo').hidden = false; $('novideo').textContent = 'The preview video could not be played.'; });
  video.src = urls['preview.webm'];
  video.addEventListener('loadedmetadata', () => { video.currentTime = offset; });
} else {
  video.hidden = true;
  $('novideo').hidden = false;
}

function setMotion(time) {
  t = Math.min(Math.max(0, time), clipDuration);
  if (mixer && action) {
    action.time = t;
    mixer.update(0);
  }
  const s = $('scrub');
  s.value = String(Math.round((t / Math.max(clipDuration, 1e-6)) * 1000));
  s.setAttribute('aria-valuetext', `${t.toFixed(2)} s`);
  $('time').textContent = `${t.toFixed(2)} / ${clipDuration.toFixed(2)} s`;
}

function seek(time) {
  setMotion(time);
  if (hasVideo && video.readyState >= 1) {
    video.currentTime = offset + t;
    // A video that reached its end is paused; restart it when we wrap while playing.
    if (playing && video.paused) video.play().catch(() => {});
  }
}

function setPlaying(p) {
  playing = p;
  $('play').textContent = p ? 'Pause' : 'Play';
  $('play').setAttribute('aria-pressed', String(p));
  last = performance.now();
  if (hasVideo) {
    video.playbackRate = Number($('speed').value);
    if (p) video.play().catch(() => {}); else video.pause();
  }
}

function frame(now) {
  const dt = (now - last) / 1000;
  last = now;
  if (ready && playing) {
    if (hasVideo && !videoFailed) {
      // The video is the master clock. While it seeks or buffers, the character waits for it.
      if (!video.paused && video.readyState >= 2) setMotion(video.currentTime - offset);
    } else {
      setMotion(t + dt * Number($('speed').value));
    }
    if (t >= clipDuration - 1e-3) {
      if ($('looping').checked) seek(0);
      else setPlaying(false);
    }
  }
  if ($('follow').checked && hips) {
    const p = new THREE.Vector3();
    hips.getWorldPosition(p);
    const dx = p.x - controls.target.x;
    const dz = p.z - controls.target.z;
    controls.target.x += dx * 0.15;
    controls.target.z += dz * 0.15;
    camera.position.x += dx * 0.15;
    camera.position.z += dz * 0.15;
  }
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------- controls
$('play').addEventListener('click', () => setPlaying(!playing));
$('prev').addEventListener('click', () => { setPlaying(false); seek(t - frameTime); });
$('next').addEventListener('click', () => { setPlaying(false); seek(t + frameTime); });
$('scrub').addEventListener('input', (e) => { seek((Number(e.target.value) / 1000) * clipDuration); });
$('speed').addEventListener('change', () => { if (hasVideo) video.playbackRate = Number($('speed').value); });
if (hasVideo) {
  video.addEventListener('ended', () => { if (playing && $('looping').checked) seek(0); });
  video.addEventListener('timeupdate', () => {
    if (playing && video.currentTime > offset + clipDuration + 0.05) {
      if ($('looping').checked) seek(0); else setPlaying(false);
    }
  });
}
document.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' && e.target.type === 'range' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
  if (tag === 'SELECT' || tag === 'A' || (tag === 'BUTTON' && e.key === ' ')) return;
  if (e.key === ' ' || e.key === 'k') { e.preventDefault(); setPlaying(!playing); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); setPlaying(false); seek(t - frameTime); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); setPlaying(false); seek(t + frameTime); }
  else if (e.key === 'Home') { e.preventDefault(); seek(0); }
  else if (e.key === 'End') { e.preventDefault(); seek(clipDuration); }
});

// for automated checks (tests and screenshots)
window.__v2m = {
  get ready() { return ready; },
  get time() { return t; },
  get videoTime() { return hasVideo ? video.currentTime - offset : null; },
  seek, setPlaying,
  snapshot: () => { renderer.render(scene, camera); return canvas.toDataURL('image/png'); },
};
