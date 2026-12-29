#!/usr/bin/env node
// Creates the small three.js project used for the live agent demo, and serves it like a dev server.
// The page loads a 17 MB GLB but forgets the lights, so the model renders as a black shape.
// The project is a git repo, so the agent's own edit shows up as a real diff afterwards.
//
// Usage: node demo/agent-project.mjs --model <AntiqueCamera.glb> --dir <project dir> [--port 5173] [--reset]
//   --reset   delete everything in --dir and recreate the project (otherwise an existing project is served
//             as it is, and any other folder that is not empty is refused)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const dir = path.resolve(arg('--dir', path.join(root, 'demo', 'agent-project')));
const port = Number(arg('--port', '5173'));
// The installed three.js (this repo's dependency), linked into the project as node_modules/three.
const THREE_PKG = path.dirname(path.dirname(fileURLToPath(import.meta.resolve('three'))));
const THREE_ROOT = path.join(dir, 'node_modules', 'three');

export const BROKEN_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Antique camera</title>
<style>html,body{margin:0;height:100%;background:#111}canvas{display:block;width:100%;height:100%}</style>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
</head><body><canvas id="viewer"></canvas>
<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const canvas = document.getElementById('viewer');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setSize(innerWidth, innerHeight, false);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1d22);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 200);
camera.position.set(5.2, 6.6, 10.4);
camera.lookAt(-0.3, 3.5, -0.2);
new GLTFLoader().load('/models/camera.glb', (gltf) => scene.add(gltf.scene));
renderer.setAnimationLoop(() => renderer.render(scene, camera));
</script></body></html>
`;

// The project's own dev server: `npm run dev` runs it, and this script starts the same file, so the
// project matches its README and package.json (an agent that looks for serve.mjs finds it).
export const SERVE_MJS = `import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const THREE_ROOT = path.join(dir, 'node_modules', 'three');
const port = Number(process.env.PORT ?? 5173);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png' };

// /three/ serves node_modules/three, /models/ serves public/models/, everything else the project root.
http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
  const file = p.startsWith('/three/')
    ? path.join(THREE_ROOT, p.slice(7))
    : p.startsWith('/models/')
      ? path.join(dir, 'public', p)
      : path.join(dir, p === '/' ? 'index.html' : p);
  if (!file.startsWith(THREE_ROOT + path.sep) && !file.startsWith(dir + path.sep)) return res.writeHead(403).end();
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end('not found');
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(fs.readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(\`serving \${dir} at http://localhost:\${port}/\`));
`;

const reset = process.argv.includes('--reset');
if (reset || !fs.existsSync(path.join(dir, 'index.html'))) {
  if (!reset && fs.existsSync(dir) && fs.readdirSync(dir).length) {
    console.error(`${dir} is not empty and has no index.html, so it is not the demo project. Pick another --dir, or pass --reset to delete everything in it.`);
    process.exit(1);
  }
  const model = path.resolve(arg('--model', path.join(root, 'bench', 'models', 'AntiqueCamera.glb')));
  if (!fs.existsSync(model)) {
    console.error(`No model at ${model}. Pass --model <AntiqueCamera.glb>.`);
    process.exit(1);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'public', 'models'), { recursive: true });
  fs.copyFileSync(model, path.join(dir, 'public', 'models', 'camera.glb'));
  fs.writeFileSync(path.join(dir, 'index.html'), BROKEN_PAGE);
  const threeVersion = JSON.parse(fs.readFileSync(path.join(THREE_PKG, 'package.json'), 'utf8')).version;
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'camera-product-page', private: true, type: 'module', scripts: { dev: 'node serve.mjs' }, dependencies: { three: `^${threeVersion}` } }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');
  fs.writeFileSync(path.join(dir, 'serve.mjs'), SERVE_MJS);
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.symlinkSync(THREE_PKG, THREE_ROOT, 'dir');
  fs.writeFileSync(
    path.join(dir, 'README.md'),
    `# Antique camera product page\n\nA three.js page that shows \`public/models/camera.glb\`. The dev server (\`npm run dev\`, which runs \`serve.mjs\`) is already running at http://localhost:${port}/.\nIt serves \`/three/\` from \`node_modules/three\` and \`/models/\` from \`public/models/\`.\n`,
  );
  const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', 'add', '.');
  git('-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', 'commit', '-q', '-m', 'Product page with the camera model');
}

if (!fs.existsSync(path.join(dir, 'serve.mjs'))) fs.writeFileSync(path.join(dir, 'serve.mjs'), SERVE_MJS);
process.env.PORT = String(port);
await import(pathToFileURL(path.join(dir, 'serve.mjs')).href);
