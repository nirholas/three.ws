// Renders an animated GLB to a smooth 1920x1080 30 fps MP4, one frame at a time
// (no GPU here, so real-time capture would stutter). Usage:
//   node hero-render.mjs <model.glb> <out.mp4> [--seconds 8] [--orbit 50] [--three <node_modules/three dir>]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const [glb, out] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
if (!glb || !out) { console.error('usage: hero-render.mjs <model.glb> <out.mp4> [--seconds 8] [--orbit 50] --three <dir> --pw <playwright-core dir>'); process.exit(1); }
const SECONDS = Number(opt('seconds', 8));
const ORBIT = Number(opt('orbit', 50));
const FPS = 30, W = 1920, H = 1080;
const threeDir = path.resolve(opt('three'));
const { chromium } = createRequire(path.resolve(opt('pw')) + '/')('./index.js');

const page = `<!doctype html><meta charset=utf-8><style>html,body{margin:0;background:#0b0d10;overflow:hidden}</style>
<script type=importmap>{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type=module>
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
r.setSize(${W}, ${H}); r.setPixelRatio(1);
r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(r.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0b0d10');
scene.fog = new THREE.Fog('#0b0d10', 6, 14);
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const key = new THREE.DirectionalLight('#fff2e0', 2.6); key.position.set(2.5, 5, 3.5); key.castShadow = true;
key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 6; Object.assign(key.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 });
scene.add(key);
const rim = new THREE.DirectionalLight('#7fb4ff', 1.6); rim.position.set(-3, 3, -4); scene.add(rim);
// Floor: a soft spotlight pool that fades into the background, plus a faint grid.
const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 96), new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  vertexShader: 'varying vec2 v; void main(){ v = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: 'varying vec2 v; void main(){ float d = length(v)/6.; float a = smoothstep(1.,0.,d); gl_FragColor = vec4(vec3(0.22,0.235,0.27)*a, a*0.95); }',
}));
floor.rotation.x = -Math.PI / 2; scene.add(floor);
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.ShadowMaterial({ opacity: 0.45 }));
shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.002; shadow.receiveShadow = true; scene.add(shadow);
const grid = new THREE.GridHelper(12, 48, '#2a3140', '#1a1f29'); grid.material.transparent = true; grid.material.opacity = 0.35; grid.position.y = 0.001; scene.add(grid);
const cam = new THREE.PerspectiveCamera(30, ${W}/${H}, 0.05, 100);
const gltf = await new GLTFLoader().loadAsync('/model.glb');
const model = gltf.scene; scene.add(model);
model.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
const mixer = new THREE.AnimationMixer(model);
const clip = gltf.animations[0];
if (clip) mixer.clipAction(clip).play();
// Frame the character from its bounds at a few poses, so the dance never leaves the shot.
const box = new THREE.Box3();
for (let i = 0; i <= 8; i++) { mixer.setTime((clip ? clip.duration : 0) * i / 8); model.updateMatrixWorld(true); box.expandByObject(model); }
const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
model.position.x -= center.x; model.position.z -= center.z; model.position.y -= box.min.y;
const h = size.y, dist = (h * 0.74) / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
const target = new THREE.Vector3(0, h * 0.56, 0);
window.__info = { duration: clip ? clip.duration : 0, tracks: clip ? clip.tracks.length : 0, height: h };
window.__frame = (t, k) => {
  mixer.setTime(t);
  const a = THREE.MathUtils.degToRad(-${ORBIT} / 2 + ${ORBIT} * k + 20);
  cam.position.set(Math.sin(a) * dist, h * 0.62, Math.cos(a) * dist);
  cam.lookAt(target);
  r.render(scene, cam);
};
window.__ready = true;
</script>`;

const types = { '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.html': 'text/html' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = null;
  if (u === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(page); }
  if (u === '/model.glb') f = path.resolve(glb);
  else if (u.startsWith('/three/')) f = path.join(threeDir, u.slice(7));
  // Only the model and files inside the three.js package are served.
  const allowed = f && (u === '/model.glb' || f.startsWith(threeDir + path.sep));
  if (!allowed || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const frames = fs.mkdtempSync(path.join(os.tmpdir(), 'hero-'));
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const p = await browser.newPage({ viewport: { width: W, height: H } });
  p.on('pageerror', e => console.error('page error:', e.message));
  await p.goto(url);
  await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
  const info = await p.evaluate(() => window.__info);
  console.log('clip', info);
  const cdp = await p.context().newCDPSession(p);
  const n = SECONDS * FPS;
  for (let i = 0; i < n; i++) {
    const t = info.duration ? (i / FPS) % info.duration : 0;
    await p.evaluate(([t, k]) => window.__frame(t, k), [t, i / (n - 1)]);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
    fs.writeFileSync(path.join(frames, `f${String(i).padStart(5, '0')}.png`), Buffer.from(data, 'base64'));
    if (i % 30 === 0) console.log(`frame ${i}/${n}`);
  }
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', path.join(frames, 'f%05d.png'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', '-preset', 'slow', '-movflags', '+faststart', path.resolve(out)]);
  console.log('wrote', out);
} finally {
  await browser.close(); server.close(); fs.rmSync(frames, { recursive: true, force: true });
}
