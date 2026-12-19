import path from 'node:path';
import { ToolError } from '../config.js';
import { loadModel } from '../io/model.js';
import { openSource } from '../io/source.js';
import { analyze, type Analysis } from './analyze.js';
import { checkColor } from './render.js';
import type { ToolEnv, ToolOutput } from './types.js';

/** Versions the generated code pins. Checked against npm on 2026-12-18. */
export const EMBED_VERSIONS = {
  three: '0.187.0',
  modelViewer: '4.4.0',
  meshoptimizer: '1.3.0',
  r3f: '^9.8.2',
  drei: '^10.7.9',
  react: '^19.3.1',
};
export const CDN = {
  three: `https://cdn.jsdelivr.net/npm/three@${EMBED_VERSIONS.three}/`,
  modelViewer: `https://cdn.jsdelivr.net/npm/@google/model-viewer@${EMBED_VERSIONS.modelViewer}/dist/model-viewer.min.js`,
  /** Classic script defining a global MeshoptDecoder, the form model-viewer loads. */
  meshoptClassic: 'https://cdn.jsdelivr.net/npm/meshoptimizer@1.3.0/meshopt_decoder.cjs',
};

export interface EmbedArgs {
  model: string;
  target: 'three' | 'r3f' | 'model-viewer';
  model_url?: string;
  style?: 'html' | 'module';
  animation?: string;
  auto_rotate?: boolean;
  background?: string;
}

export interface Framing {
  center: [number, number, number];
  position: [number, number, number];
  near: number;
  far: number;
  /** OrbitControls zoom limits, chosen so near/far never clip the model. */
  minDistance: number;
  maxDistance: number;
  fov: number;
  radius: number;
}

const r = (v: number) => +v.toPrecision(5);

/** Three-quarter front camera that fits the bounding sphere, with near/far bracketing the model. */
export function frameFromBounds(a: Analysis, fov = 45): Framing {
  if (!a.bounds) throw new ToolError('The model has no geometry to frame.', 'empty_model');
  const c = a.bounds.center as [number, number, number];
  const radius = Math.max(Math.hypot(...a.bounds.size) / 2, 1e-6);
  const dist = (radius / Math.sin(((fov / 2) * Math.PI) / 180)) * 1.05;
  const dir = [0.5, 0.35, 1];
  const len = Math.hypot(...dir);
  const position = c.map((v, i) => r(v + (dir[i] / len) * dist)) as [number, number, number];
  // Zoom range: from just outside the bounding sphere to 4x the start distance. near/far cover
  // that whole range (near < minDistance - radius, far > maxDistance + radius), so zooming never clips.
  const minDistance = radius * 1.2;
  const maxDistance = dist * 4;
  return {
    center: c.map(r) as Framing['center'],
    position,
    near: r(radius / 10),
    far: r(maxDistance + radius * 2),
    minDistance: r(minDistance),
    maxDistance: r(maxDistance),
    fov,
    radius: r(radius),
  };
}

export interface EmbedNeeds {
  draco: boolean;
  meshopt: boolean;
  ktx2: boolean;
  clips: string[];
  clip: string | null;
  attribution: string | null;
}

export function needsOf(a: Analysis, animation?: string): EmbedNeeds {
  const used = a.extensions.used;
  const clips = a.animations.map((x) => x.name);
  if (animation && !clips.includes(animation)) throw new ToolError(`Animation "${animation}" not found. Clips: ${clips.join(', ') || '(none)'}.`, 'bad_input');
  return {
    draco: used.includes('KHR_draco_mesh_compression'),
    meshopt: used.includes('EXT_meshopt_compression') || used.includes('KHR_meshopt_compression'),
    ktx2: used.includes('KHR_texture_basisu'),
    clips,
    clip: animation ?? clips[0] ?? null,
    attribution: a.asset.copyright,
  };
}

// Strings from the model (animation names, copyright, file name) are untrusted: a hostile file
// must not be able to inject markup or code into the snippet an agent pastes into a site.
// Each output context gets its own escaping.

/** A JavaScript string literal that is also safe inside an HTML <script> block. */
const js = (v: unknown) =>
  JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

/** An HTML attribute value, quoted. */
const attr = (v: string) => `"${escapeHtml(v)}"`;

/** Text that is safe inside a // comment and an <!-- --> comment: one line, no comment terminators. */
export function commentText(s: string): string {
  return s
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/-->|--!>|<!--|\*\/|\/\*/g, ' ')
    .replace(/--/g, '- -')
    .replace(/[<>]/g, ' ')
    .slice(0, 400)
    .trim();
}

function attributionComment(n: EmbedNeeds, style: 'html' | 'js'): string {
  if (!n.attribution) return '';
  const text = commentText(`Model: ${n.attribution}`);
  return style === 'html' ? `<!-- ${text} -->\n` : `// ${text}\n`;
}

export function threeCode(f: Framing, n: EmbedNeeds, url: string, opts: { style: 'html' | 'module'; autoRotate: boolean; background?: string; title: string }): string {
  const imports = [
    "import * as THREE from 'three';",
    "import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';",
    "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
    "import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';",
    n.draco ? "import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';" : '',
    n.ktx2 ? "import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';" : '',
    n.meshopt ? "import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';" : '',
  ].filter(Boolean);
  const bg = opts.background && opts.background !== 'transparent' ? `scene.background = new THREE.Color(${js(opts.background)});\n` : '';
  const loaderLines = ['const loader = new GLTFLoader();'];
  if (n.draco) loaderLines.push(`loader.setDRACOLoader(new DRACOLoader().setDecoderPath(${js(CDN.three + 'examples/jsm/libs/draco/gltf/')}));`);
  if (n.ktx2) loaderLines.push(`loader.setKTX2Loader(new KTX2Loader().setTranscoderPath(${js(CDN.three + 'examples/jsm/libs/basis/')}).detectSupport(renderer));`);
  if (n.meshopt) loaderLines.push('loader.setMeshoptDecoder(MeshoptDecoder);');
  const anim = n.clip
    ? `    mixer = new THREE.AnimationMixer(gltf.scene);
    const clip = THREE.AnimationClip.findByName(gltf.animations, ${js(n.clip)}) ?? gltf.animations[0];
    mixer.clipAction(clip).play();
`
    : '';
  const body = `${opts.style === 'module' ? 'export function mountModel(canvas) {\n' : "const canvas = document.getElementById('viewer');\n"}const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;

const scene = new THREE.Scene();
${bg}// Neutral studio lighting from an environment map (no HDR download needed).
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

// Camera framed from the model's bounds: center ${f.center.join(', ')}, radius ${f.radius}.
const camera = new THREE.PerspectiveCamera(${f.fov}, 1, ${f.near}, ${f.far});
camera.position.set(${f.position.join(', ')});
const controls = new OrbitControls(camera, canvas);
controls.target.set(${f.center.join(', ')});
controls.enableDamping = true;
controls.minDistance = ${f.minDistance};
controls.maxDistance = ${f.maxDistance};
${opts.autoRotate ? 'controls.autoRotate = true;\n' : ''}controls.update();

${loaderLines.join('\n')}
let mixer = null;
loader.load(
  ${js(url)},
  (gltf) => {
    scene.add(gltf.scene);
${anim}  },
  undefined,
  (error) => console.error('Could not load ' + ${js(url)} + ':', error),
);

const timer = new THREE.Timer();
function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}
renderer.setAnimationLoop((time) => {
  timer.update(time);
  resize();
  if (mixer) mixer.update(timer.getDelta());
  controls.update();
  renderer.render(scene, camera);
});
${opts.style === 'module' ? `
  return () => {
    renderer.setAnimationLoop(null);
    controls.dispose();
    pmrem.dispose();
    renderer.dispose();
  };
}
` : ''}`;
  if (opts.style === 'module') {
    return `${attributionComment(n, 'js')}// npm install three@${EMBED_VERSIONS.three}
// Usage: const unmount = mountModel(document.querySelector('canvas'));  (the canvas needs a CSS size)
${imports.join('\n')}

${body}`;
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(opts.title)}</title>
<style>
  html, body { margin: 0; height: 100%; }
  #viewer { display: block; width: 100%; height: 100%; touch-action: none; }
</style>
<script type="importmap">
{
  "imports": {
    "three": "${CDN.three}build/three.module.js",
    "three/addons/": "${CDN.three}examples/jsm/"
  }
}
</script>
</head>
<body>
${attributionComment(n, 'html')}<canvas id="viewer"></canvas>
<script type="module">
${imports.join('\n')}

${body}</script>
</body>
</html>
`;
}

export function r3fCode(f: Framing, n: EmbedNeeds, url: string, opts: { autoRotate: boolean; background?: string }): string {
  const threeImports = ['NeutralToneMapping', 'PMREMGenerator'];
  const extra: string[] = [];
  if (n.ktx2) extra.push("import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';");
  const extend = n.ktx2
    ? `, (loader) => {
    loader.setKTX2Loader(new KTX2Loader().setTranscoderPath(${js(CDN.three + 'examples/jsm/libs/basis/')}).detectSupport(gl));
  }`
    : '';
  const animBlock = n.clip
    ? `  const { actions } = useAnimations(animations, scene);
  useEffect(() => {
    const action = actions[${js(n.clip)}];
    action?.reset().fadeIn(0.3).play();
    return () => {
      action?.fadeOut(0.3);
    };
  }, [actions]);
`
    : '';
  const bg = opts.background && opts.background !== 'transparent' ? `\n        <color attach="background" args={[${js(opts.background)}]} />` : '';
  return `${attributionComment(n, 'js')}// npm install three@${EMBED_VERSIONS.three} @react-three/fiber@${EMBED_VERSIONS.r3f} @react-three/drei@${EMBED_VERSIONS.drei} react@${EMBED_VERSIONS.react} react-dom@${EMBED_VERSIONS.react}
import { Suspense, useEffect } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, useGLTF${n.clip ? ', useAnimations' : ''} } from '@react-three/drei';
import { ${threeImports.join(', ')} } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
${extra.join('\n')}${extra.length ? '\n' : ''}
const MODEL_URL = ${js(url)};

// Neutral studio lighting from an environment map (no HDR download needed).
function StudioEnvironment() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    return () => {
      scene.environment = null;
      env.dispose();
      pmrem.dispose();
    };
  }, [gl, scene]);
  return null;
}

function Model(props) {
${n.ktx2 ? '  const gl = useThree((s) => s.gl);\n' : ''}  // useGLTF(url, draco, meshopt): drei wires the Draco and meshopt decoders.
  const { scene${n.clip ? ', animations' : ''} } = useGLTF(MODEL_URL, ${n.draco}, ${n.meshopt}${extend});
${animBlock}  return <primitive object={scene} {...props} />;
}

export default function ModelViewer() {
  // The parent must have a height: <Canvas> fills its container.
  return (
    <div style={{ width: '100%', height: '100%', minHeight: 400 }}>
      <Canvas
        camera={{ position: [${f.position.join(', ')}], fov: ${f.fov}, near: ${f.near}, far: ${f.far} }}
        onCreated={({ gl }) => {
          gl.toneMapping = NeutralToneMapping;
        }}
      >${bg}
        <StudioEnvironment />
        <Suspense fallback={null}>
          <Model />
        </Suspense>
        <OrbitControls makeDefault target={[${f.center.join(', ')}]} minDistance={${f.minDistance}} maxDistance={${f.maxDistance}} enableDamping${opts.autoRotate ? ' autoRotate' : ''} />
      </Canvas>
    </div>
  );
}

${
    n.ktx2
      ? '// No useGLTF.preload here: it would cache a loader without the KTX2 transcoder (useLoader caches per URL).\n'
      : `useGLTF.preload(MODEL_URL, ${n.draco}, ${n.meshopt});\n`
  }`;
}

export function modelViewerCode(f: Framing, n: EmbedNeeds, url: string, opts: { autoRotate: boolean; background?: string; alt: string }): string {
  // The three.js and R3F camera, as model-viewer's spherical orbit: theta around Y from +Z, phi down from +Y.
  const d = f.position.map((v, i) => v - f.center[i]);
  const dist = Math.hypot(d[0], d[1], d[2]);
  const deg = (rad: number) => r((rad * 180) / Math.PI);
  const theta = deg(Math.atan2(d[0], d[2]));
  const phi = deg(Math.acos(Math.min(1, Math.max(-1, d[1] / dist))));
  const attrs = [
    `src=${attr(url)}`,
    `alt=${attr(opts.alt)}`,
    'camera-controls',
    'touch-action="pan-y"',
    `camera-target="${f.center.map((v) => `${v}m`).join(' ')}"`,
    `camera-orbit="${theta}deg ${phi}deg ${r(dist)}m"`,
    `field-of-view="${f.fov}deg"`,
    // model-viewer's automatic limits (max field of view 30°, max radius from its own framing) would
    // clamp the camera above tighter than the three.js embed; use the same zoom range as OrbitControls.
    `max-field-of-view="${f.fov}deg"`,
    `min-camera-orbit="auto auto ${r(f.minDistance)}m"`,
    `max-camera-orbit="auto auto ${r(f.maxDistance)}m"`,
    'environment-image="neutral"',
    'tone-mapping="neutral"',
    'shadow-intensity="1"',
    'ar',
    'ar-modes="webxr scene-viewer quick-look"',
  ];
  if (n.clip) attrs.push('autoplay', `animation-name=${attr(n.clip)}`);
  if (opts.autoRotate) attrs.push('auto-rotate');
  const bg = opts.background && opts.background !== 'transparent' ? ` background-color: ${escapeHtml(opts.background)};` : '';
  const meshopt = n.meshopt
    ? `<script>
  // This model uses EXT_meshopt_compression. model-viewer has no meshopt decoder built in:
  // tell it where to load one, before model-viewer itself loads.
  self.ModelViewerElement = self.ModelViewerElement || {};
  self.ModelViewerElement.meshoptDecoderLocation = ${js(CDN.meshoptClassic)};
</script>
`
    : '';
  return `${attributionComment(n, 'html')}${meshopt}<script type="module" src="${CDN.modelViewer}"></script>

<!-- camera-target, camera-orbit and field-of-view open on the same three-quarter view as the three.js and React Three Fiber embeds.
     It fetches its Draco and KTX2 decoders from Google's CDN on demand. "ar" adds an AR button on phones (Scene Viewer / Quick Look / WebXR). -->
<model-viewer
  ${attrs.join('\n  ')}
  style="display: block; width: 100%; height: 480px;${bg}">
</model-viewer>
`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export async function generateEmbedTool(env: ToolEnv, args: EmbedArgs): Promise<ToolOutput> {
  const src = await openSource(args.model, env);
  if (src.format !== 'glb' && src.format !== 'gltf') {
    throw new ToolError(`Web viewers load glTF. Convert ${src.format.toUpperCase()} to GLB first (convert_model), then generate the embed for the .glb.`, 'unsupported_format');
  }
  const model = await loadModel(src, env.config.limits);
  const a = analyze(model, { treeLimit: 0, topologyMaxTriangles: 0 });
  const background = checkColor(args.background);
  const f = frameFromBounds(a);
  const n = needsOf(a, args.animation);
  const url = args.model_url ?? `/${src.name}`;
  const title = path.basename(src.name, path.extname(src.name));
  let code: string;
  let lang: string;
  if (args.target === 'three') {
    code = threeCode(f, n, url, { style: args.style ?? 'html', autoRotate: !!args.auto_rotate, background, title });
    lang = args.style === 'module' ? 'js' : 'html';
  } else if (args.target === 'r3f') {
    code = r3fCode(f, n, url, { autoRotate: !!args.auto_rotate, background });
    lang = 'jsx';
  } else {
    code = modelViewerCode(f, n, url, { autoRotate: !!args.auto_rotate, background, alt: `3D model: ${title}` });
    lang = 'html';
  }
  const notes = [
    `Framed from bounds: center (${f.center.join(', ')}), radius ${f.radius}; camera at (${f.position.join(', ')}), fov ${f.fov}, near ${f.near}, far ${f.far}.`,
    n.draco || n.meshopt || n.ktx2 ? `Decoders included because the model uses: ${[n.draco && 'Draco', n.meshopt && 'meshopt', n.ktx2 && 'KTX2/Basis'].filter(Boolean).join(', ')}.` : 'No compression extensions: no decoders needed.',
    n.clip ? `Plays animation "${n.clip}" (clips: ${n.clips.join(', ')}).` : '',
    n.attribution ? `Attribution from the asset: "${n.attribution}" — keep it visible if the licence requires it (CC-BY does).` : 'The asset has no copyright field; check its licence before shipping.',
    `Serve the model at ${url} (in Vite/Next/CRA put it in public${url.startsWith('/') ? url : '/' + url}).`,
    a.scale.verdict !== 'ok' ? `Warning: ${a.scale.message}` : '',
    a.upAxis.likely === 'z' ? 'Warning: the model looks Z-up; it will appear lying down. Re-export Y-up.' : '',
  ].filter(Boolean);
  return {
    text: `${args.target} embed for ${src.display}:\n\n\`\`\`${lang}\n${code}\`\`\`\n\n${notes.map((x) => `- ${x}`).join('\n')}`,
    data: { target: args.target, code, framing: f, needs: n, versions: EMBED_VERSIONS },
  };
}
