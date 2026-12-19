import type { Document, Node, Primitive, Scene, Texture } from '@gltf-transform/core';
import { fmtBytes } from '../config.js';
import { estimateGpuBytes, readImageHeader } from '../io/images.js';
import type { LoadedModel } from '../io/model.js';

/** Extensions three.js r187 GLTFLoader understands. Anything else that is *required* will not load in three. */
export const THREE_SUPPORTED_EXTENSIONS = new Set([
  'KHR_draco_mesh_compression',
  'KHR_lights_punctual',
  'KHR_materials_anisotropy',
  'KHR_materials_clearcoat',
  'KHR_materials_dispersion',
  'KHR_materials_emissive_strength',
  'KHR_materials_ior',
  'KHR_materials_iridescence',
  'KHR_materials_sheen',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_unlit',
  'KHR_materials_volume',
  'KHR_mesh_quantization',
  'KHR_texture_basisu',
  'KHR_texture_transform',
  'EXT_materials_bump',
  'EXT_mesh_gpu_instancing',
  'EXT_meshopt_compression',
  'EXT_texture_avif',
  'EXT_texture_webp',
]);

const MODE_NAMES = ['POINTS', 'LINES', 'LINE_LOOP', 'LINE_STRIP', 'TRIANGLES', 'TRIANGLE_STRIP', 'TRIANGLE_FAN'];

export function primitiveTriangles(p: Primitive): number {
  const n = p.getIndices()?.getCount() ?? p.getAttribute('POSITION')?.getCount() ?? 0;
  switch (p.getMode()) {
    case 4:
      return Math.floor(n / 3);
    case 5:
    case 6:
      return Math.max(0, n - 2);
    default:
      return 0;
  }
}

export interface TextureInfo {
  index: number;
  name: string;
  uri: string | null;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  gpuBytes: number;
  powerOfTwo: boolean;
  usedBy: string[];
}

export interface Analysis {
  file: { name: string; source: string; format: string; bytes: number };
  asset: { generator: string | null; copyright: string | null };
  extensions: { used: string[]; required: string[]; requiredButUnsupportedByThree: string[] };
  counts: {
    scenes: number;
    nodes: number;
    meshes: number;
    primitives: number;
    triangles: number;
    vertices: number;
    renderedTriangles: number;
    drawCalls: number;
    materials: number;
    textures: number;
    animations: number;
    skins: number;
    joints: number;
    morphTargets: number;
    cameras: number;
    lights: number;
    instancedNodes: number;
  };
  bytes: { total: number; geometry: number; textures: number; animation: number; textureGpu: number };
  bounds: { min: number[]; max: number[]; size: number[]; center: number[] } | null;
  scale: { largestDimension: number; verdict: 'ok' | 'tiny' | 'huge' | 'empty'; message: string };
  upAxis: { likely: 'y' | 'z' | 'unknown'; confidence: 'high' | 'medium' | 'low'; evidence: string[] };
  sceneGraph: string[];
  meshes: Array<{ name: string; instances: number; primitives: Array<{ mode: string; triangles: number; vertices: number; attributes: string[]; material: string | null; morphTargets: number; compression: string | null }> }>;
  materials: Array<{
    name: string;
    alphaMode: string;
    alphaCutoff?: number;
    doubleSided: boolean;
    baseColorFactor: number[];
    metallic: number;
    roughness: number;
    emissive: number[];
    textures: string[];
    extensions: string[];
  }>;
  textures: TextureInfo[];
  animations: Array<{ name: string; duration: number; channels: number; paths: Record<string, number> }>;
  skins: Array<{ name: string; joints: number }>;
  morphs: { meshes: number; maxTargets: number; names: string[] };
  topology: { checkedTriangles: number; openEdges: number; nonManifoldEdges: number; degenerateTriangles: number; duplicateTriangles: number; skipped?: string } | null;
  missing: string[];
  warnings: string[];
  notes: string[];
}

function nodeLabel(n: Node, tris: (m: Node) => number): string {
  const parts = [`"${n.getName() || '(unnamed)'}"`];
  const mesh = n.getMesh();
  if (mesh) parts.push(`mesh "${mesh.getName() || '(unnamed)'}" ${mesh.listPrimitives().length} prim, ${tris(n).toLocaleString('en-US')} tris`);
  if (n.getSkin()) parts.push(`skin ${n.getSkin()!.listJoints().length} joints`);
  if (n.getCamera()) parts.push(`camera ${n.getCamera()!.getType()}`);
  if (n.getExtension('KHR_lights_punctual')) parts.push('light');
  if (n.getExtension('EXT_mesh_gpu_instancing')) parts.push('gpu-instanced');
  const t = n.getTranslation();
  const r = n.getRotation();
  const s = n.getScale();
  const xf: string[] = [];
  if (t.some((v) => Math.abs(v) > 1e-6)) xf.push(`T(${t.map((v) => +v.toFixed(3)).join(', ')})`);
  if (Math.abs(r[3]) < 0.99999) xf.push(`R(${r.map((v) => +v.toFixed(3)).join(', ')})`);
  if (s.some((v) => Math.abs(v - 1) > 1e-6)) xf.push(`S(${s.map((v) => +v.toFixed(4)).join(', ')})`);
  if (xf.length) parts.push(xf.join(' '));
  return parts.join(' · ');
}

function textureUsage(doc: Document, tex: Texture): string[] {
  const out: string[] = [];
  for (const edge of doc.getGraph().listParentEdges(tex)) {
    const parent = edge.getParent() as unknown as { getName?: () => string; propertyType?: string; listParents?: () => Array<{ getName?: () => string; propertyType?: string }> };
    if (parent.propertyType === 'Root') continue;
    let owner = parent.getName?.() || parent.propertyType || '?';
    if (parent.propertyType !== 'Material' && parent.listParents) {
      const mat = parent.listParents().find((p) => p.propertyType === 'Material');
      if (mat) owner = `${mat.getName?.() || '(unnamed material)'}`;
    }
    out.push(`${owner}.${edge.getName()}`);
  }
  return [...new Set(out)];
}

function topology(doc: Document, maxTris: number, size: number): Analysis['topology'] {
  let total = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) if (p.getMode() === 4) total += primitiveTriangles(p);
  if (total === 0) return null;
  if (total > maxTris) return { checkedTriangles: 0, openEdges: 0, nonManifoldEdges: 0, degenerateTriangles: 0, duplicateTriangles: 0, skipped: `more than ${maxTris} triangles` };
  let open = 0;
  let nonManifold = 0;
  let degenerate = 0;
  let duplicate = 0;
  const q = size > 0 ? size * 1e-6 : 1e-9;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      if (p.getMode() !== 4) continue;
      const pos = p.getAttribute('POSITION');
      if (!pos) continue;
      // Merge vertices by quantized position so UV/normal seams don't count as open edges.
      const ids = new Map<string, number>();
      const vid = new Uint32Array(pos.getCount());
      const el = [0, 0, 0];
      for (let i = 0; i < pos.getCount(); i++) {
        pos.getElement(i, el);
        const k = `${Math.round(el[0] / q)},${Math.round(el[1] / q)},${Math.round(el[2] / q)}`;
        let id = ids.get(k);
        if (id === undefined) ids.set(k, (id = ids.size));
        vid[i] = id;
      }
      const idx = p.getIndices();
      const n = idx ? idx.getCount() : pos.getCount();
      const edges = new Map<number, number>();
      const faces = new Set<string>();
      const V = ids.size + 1;
      for (let t = 0; t + 2 < n; t += 3) {
        const a = vid[idx ? idx.getScalar(t) : t];
        const b = vid[idx ? idx.getScalar(t + 1) : t + 1];
        const c = vid[idx ? idx.getScalar(t + 2) : t + 2];
        if (a === b || b === c || a === c) {
          degenerate++;
          continue;
        }
        // Same three corners twice (either winding): coplanar overlap, the classic z-fighting source.
        const fk = [a, b, c].sort((x, y) => x - y).join(',');
        if (faces.has(fk)) duplicate++;
        else faces.add(fk);
        for (const [u, v] of [
          [a, b],
          [b, c],
          [c, a],
        ]) {
          const key = u < v ? u * V + v : v * V + u;
          edges.set(key, (edges.get(key) ?? 0) + 1);
        }
      }
      for (const c of edges.values()) {
        if (c === 1) open++;
        else if (c > 2) nonManifold++;
      }
    }
  }
  return { checkedTriangles: total, openEdges: open, nonManifoldEdges: nonManifold, degenerateTriangles: degenerate, duplicateTriangles: duplicate };
}

export function analyze(model: LoadedModel, opts: { treeLimit?: number; topologyMaxTriangles?: number } = {}): Analysis {
  const { doc, source, facts } = model;
  const root = doc.getRoot();
  const warnings: string[] = [];
  const treeLimit = opts.treeLimit ?? 120;

  // Mesh instance counts across all scenes' node trees.
  const meshInstances = new Map<unknown, number>();
  const scene = root.getDefaultScene() ?? root.listScenes()[0] ?? null;
  const sceneNodes: Node[] = [];
  if (scene) scene.traverse((n) => sceneNodes.push(n));
  let instancedNodes = 0;
  let drawCalls = 0;
  let renderedTriangles = 0;
  for (const n of sceneNodes) {
    const mesh = n.getMesh();
    if (!mesh) continue;
    meshInstances.set(mesh, (meshInstances.get(mesh) ?? 0) + 1);
    const inst = n.getExtension('EXT_mesh_gpu_instancing') as unknown as { listAttributes?: () => Array<{ getCount: () => number }> } | null;
    const instCount = inst?.listAttributes?.()[0]?.getCount() ?? 1;
    if (inst) instancedNodes++;
    drawCalls += mesh.listPrimitives().length;
    renderedTriangles += mesh.listPrimitives().reduce((s, p) => s + primitiveTriangles(p), 0) * instCount;
  }

  let primitives = 0;
  let triangles = 0;
  let vertices = 0;
  let morphTargets = 0;
  let maxTargets = 0;
  let morphMeshes = 0;
  const morphNames: string[] = [];
  const meshes: Analysis['meshes'] = [];
  for (const mesh of root.listMeshes()) {
    const prims: Analysis['meshes'][number]['primitives'] = [];
    let meshHasMorph = false;
    for (const p of mesh.listPrimitives()) {
      primitives++;
      const t = primitiveTriangles(p);
      const v = p.getAttribute('POSITION')?.getCount() ?? 0;
      triangles += t;
      vertices += v;
      const nt = p.listTargets().length;
      morphTargets += nt;
      maxTargets = Math.max(maxTargets, nt);
      if (nt) meshHasMorph = true;
      prims.push({
        mode: MODE_NAMES[p.getMode()] ?? String(p.getMode()),
        triangles: t,
        vertices: v,
        attributes: p.listSemantics(),
        material: p.getMaterial()?.getName() || (p.getMaterial() ? '(unnamed)' : null),
        morphTargets: nt,
        compression: null,
      });
    }
    if (meshHasMorph) {
      morphMeshes++;
      const names = (mesh.getExtras() as { targetNames?: string[] })?.targetNames;
      if (Array.isArray(names)) morphNames.push(...names.slice(0, 64));
    }
    meshes.push({ name: mesh.getName() || '(unnamed)', instances: meshInstances.get(mesh) ?? 0, primitives: prims });
  }
  // Mark compression from raw JSON (Document no longer knows after decoding).
  const used = facts.extensionsUsed;
  if (model.gltf) {
    const rawMeshes: Array<{ primitives?: Array<{ extensions?: Record<string, unknown> }> }> = model.gltf.json.meshes ?? [];
    rawMeshes.forEach((rm, mi) => {
      rm.primitives?.forEach((rp, pi) => {
        const target = meshes[mi]?.primitives[pi];
        if (target && rp.extensions?.KHR_draco_mesh_compression) target.compression = 'draco';
      });
    });
    if (used.includes('EXT_meshopt_compression') || used.includes('KHR_meshopt_compression')) meshes.forEach((m) => m.primitives.forEach((p) => (p.compression ??= 'meshopt')));
  }

  // Textures.
  const textures: TextureInfo[] = root.listTextures().map((tex, index) => {
    const img = tex.getImage();
    const h = img ? readImageHeader(img) : null;
    const width = h?.width ?? 0;
    const height = h?.height ?? 0;
    const pot = width > 0 && (width & (width - 1)) === 0 && (height & (height - 1)) === 0;
    return {
      index,
      name: tex.getName() || '',
      uri: tex.getURI() || null,
      mime: h?.mime ?? tex.getMimeType() ?? 'unknown',
      width,
      height,
      bytes: img?.byteLength ?? 0,
      gpuBytes: h ? estimateGpuBytes(h) : 0,
      powerOfTwo: pot,
      usedBy: textureUsage(doc, tex),
    };
  });

  // Materials.
  const materials: Analysis['materials'] = root.listMaterials().map((m) => {
    const tex: string[] = [];
    for (const edge of doc.getGraph().listChildEdges(m)) {
      const child = edge.getChild() as unknown as { propertyType?: string };
      if (child.propertyType === 'Texture') tex.push(edge.getName());
    }
    return {
      name: m.getName() || '(unnamed)',
      alphaMode: m.getAlphaMode(),
      ...(m.getAlphaMode() === 'MASK' ? { alphaCutoff: m.getAlphaCutoff() } : {}),
      doubleSided: m.getDoubleSided(),
      baseColorFactor: m.getBaseColorFactor().map((v) => +v.toFixed(4)),
      metallic: +m.getMetallicFactor().toFixed(4),
      roughness: +m.getRoughnessFactor().toFixed(4),
      emissive: m.getEmissiveFactor().map((v) => +v.toFixed(4)),
      textures: tex,
      extensions: m.listExtensions().map((e) => e.extensionName),
    };
  });

  // Animations.
  let animationBytes = 0;
  const animations = root.listAnimations().map((a, animIndex) => {
    let duration = 0;
    for (const s of a.listSamplers()) {
      const input = s.getInput();
      if (input) duration = Math.max(duration, input.getMax([0])[0] ?? 0);
      animationBytes += (input?.getByteLength() ?? 0) + (s.getOutput()?.getByteLength() ?? 0);
    }
    const paths: Record<string, number> = {};
    for (const c of a.listChannels()) {
      const p = c.getTargetPath() ?? '?';
      paths[p] = (paths[p] ?? 0) + 1;
    }
    // Unnamed clips: use the name three.js GLTFLoader gives them, so generated code can find them.
    return { name: a.getName() || `animation_${animIndex}`, duration: +duration.toFixed(3), channels: a.listChannels().length, paths };
  });
  const skins = root.listSkins().map((s) => ({ name: s.getName() || '(unnamed)', joints: s.listJoints().length }));

  // Bytes.
  let geometryBytes = 0;
  for (const acc of root.listAccessors()) geometryBytes += acc.getByteLength();
  geometryBytes = Math.max(0, geometryBytes - animationBytes);
  const textureBytes = textures.reduce((s, t) => s + t.bytes, 0);
  const textureGpu = textures.reduce((s, t) => s + t.gpuBytes, 0);

  // Bounds (world space, default scene). Skinned meshes are posed through their joints (bind pose),
  // which is what a renderer draws; this also stays right after quantization moves scale into the
  // inverse bind matrices.
  let bounds: Analysis['bounds'] = null;
  if (scene && triangles + vertices > 0) {
    const b = worldBounds(scene);
    if (b) {
      const size = b.max.map((v, i) => v - b.min[i]);
      bounds = { min: b.min.map((v) => +v.toFixed(6)), max: b.max.map((v) => +v.toFixed(6)), size: size.map((v) => +v.toFixed(6)), center: b.min.map((v, i) => +((v + b.max[i]) / 2).toFixed(6)) };
    }
  }

  const D = bounds ? Math.max(...bounds.size) : 0;
  const scale = scaleVerdict(D, skins.length > 0, source.format);
  if (scale.verdict === 'tiny' || scale.verdict === 'huge') warnings.push(scale.message);
  const upAxis = upAxisGuess(bounds, scene ? scene.listChildren() : []);
  if (scene && upAxis.confidence !== 'high') for (const w of tiltedRoots(scene.listChildren())) warnings.push(w);
  if (upAxis.likely === 'z') warnings.push(`Model looks Z-up (${upAxis.evidence.join('; ')}). In three.js it will lie on its back; re-export with +Y up or rotate -90° about X.`);

  // Scene graph text.
  const lines: string[] = [];
  const nodeTris = (n: Node) => n.getMesh()?.listPrimitives().reduce((s, p) => s + primitiveTriangles(p), 0) ?? 0;
  let shown = 0;
  let hidden = 0;
  const walk = (n: Node, depth: number) => {
    if (shown >= treeLimit) {
      hidden++;
      n.listChildren().forEach((c) => walk(c, depth + 1));
      return;
    }
    lines.push(`${'  '.repeat(depth)}- ${nodeLabel(n, nodeTris)}`);
    shown++;
    n.listChildren().forEach((c) => walk(c, depth + 1));
  };
  if (scene) {
    lines.push(`Scene "${scene.getName() || '(unnamed)'}"`);
    scene.listChildren().forEach((c) => walk(c, 1));
    if (hidden) lines.push(`  … ${hidden} more nodes not shown`);
  }

  const lights = sceneNodes.filter((n) => n.getExtension('KHR_lights_punctual')).length;
  const cameras = sceneNodes.filter((n) => n.getCamera()).length;
  const requiredUnsupported = facts.extensionsRequired.filter((e) => !THREE_SUPPORTED_EXTENSIONS.has(e));
  if (requiredUnsupported.length) warnings.push(`Required extensions three.js cannot load: ${requiredUnsupported.join(', ')}. GLTFLoader will fail or render it wrong.`);
  const unusedUsed = facts.extensionsUsed.filter((e) => !THREE_SUPPORTED_EXTENSIONS.has(e) && !facts.extensionsRequired.includes(e));
  if (unusedUsed.length) model.notes.push(`Optional extensions three.js ignores: ${unusedUsed.join(', ')}.`);

  for (const t of textures) {
    if (t.width * t.height >= 4096 * 4096) warnings.push(`Texture ${t.index}${t.name ? ` "${t.name}"` : ''} is ${t.width}x${t.height} (${fmtBytes(t.gpuBytes)} of GPU memory). Resize to 2048 or less for the web.`);
    if (t.width && !t.powerOfTwo) model.notes.push(`Texture ${t.index} is ${t.width}x${t.height}, not a power of two (fine in WebGL2; costs mipmap quality on some paths).`);
    if (t.usedBy.length === 0) model.notes.push(`Texture ${t.index} is not used by any material (prune it).`);
  }
  for (const m of meshes) for (const p of m.primitives) if (p.mode === 'TRIANGLES' && !p.attributes.includes('NORMAL')) model.notes.push(`Mesh "${m.name}" has no normals; three.js will flat-shade it (three computes none for glTF).`);
  if (model.gltf?.missing.length) for (const m of model.gltf.missing) warnings.push(`Missing ${m.kind} "${m.uri}": ${m.reason}. It will fail to load in the browser.`);
  if (drawCalls > 300) warnings.push(`${drawCalls} draw calls per frame. Merge meshes that share a material (glTF-Transform join) or use instancing.`);
  const topo = topology(doc, opts.topologyMaxTriangles ?? 2_000_000, D);
  if (topo && topo.duplicateTriangles > 0) warnings.push(`${topo.duplicateTriangles} duplicate triangles (the same face stored twice). Overlapping coplanar faces flicker (z-fighting); delete the duplicates (Blender: Merge by Distance).`);
  if (topo && topo.nonManifoldEdges > 0) warnings.push(`${topo.nonManifoldEdges} non-manifold edges (shared by 3+ triangles). Fine for rendering, but breaks 3D printing, boolean ops and some simplifiers.`);

  return {
    file: { name: source.name, source: source.display, format: source.format, bytes: source.budget.fileBytes },
    asset: { generator: facts.generator, copyright: facts.copyright },
    extensions: { used: facts.extensionsUsed, required: facts.extensionsRequired, requiredButUnsupportedByThree: requiredUnsupported },
    counts: {
      scenes: root.listScenes().length,
      nodes: root.listNodes().length,
      meshes: root.listMeshes().length,
      primitives,
      triangles,
      vertices,
      renderedTriangles,
      drawCalls,
      materials: root.listMaterials().length,
      textures: textures.length,
      animations: animations.length,
      skins: skins.length,
      joints: skins.reduce((s, k) => s + k.joints, 0),
      morphTargets,
      cameras,
      lights,
      instancedNodes,
    },
    bytes: { total: source.budget.fileBytes, geometry: geometryBytes, textures: textureBytes, animation: animationBytes, textureGpu },
    bounds,
    scale,
    upAxis,
    sceneGraph: lines,
    meshes,
    materials,
    textures,
    animations,
    skins,
    morphs: { meshes: morphMeshes, maxTargets, names: morphNames },
    topology: topo,
    missing: model.gltf?.missing.map((m) => `${m.kind} ${m.index}: ${m.uri}`) ?? [],
    warnings,
    notes: model.notes,
  };
}

export function scaleVerdict(D: number, skinned: boolean, format = 'glb'): Analysis['scale'] {
  if (!(D > 0)) return { largestDimension: 0, verdict: 'empty', message: 'Model has no measurable geometry.' };
  const d = +D.toPrecision(4);
  if (format === 'stl' && D > 2) {
    return {
      largestDimension: d,
      verdict: 'huge',
      message: `Largest dimension is ${d} units. STL files carry no units; CAD and 3D-printing tools write millimeters, so this is probably ${+(D / 1000).toPrecision(3)} m. Convert with source_units: "mm".`,
    };
  }
  const lo = skinned ? 0.1 : 0.02;
  const hi = skinned ? 10 : 50;
  if (D < lo) {
    const hint = D * 100 >= lo ? 'multiply by 100 (it was probably scaled down by a unit mismatch)' : D * 1000 >= lo ? 'multiply by 1000' : 'check the export scale';
    return { largestDimension: d, verdict: 'tiny', message: `Largest dimension is ${d} m (glTF units are meters). That is tiny${skinned ? ' for a character' : ''}; the camera will likely not see it. Fix: ${hint}.` };
  }
  if (D > hi) {
    const cm = +(D / 100).toPrecision(3);
    const mm = +(D / 1000).toPrecision(3);
    const guess = skinned
      ? D / 100 <= 3 ? `centimeters (${cm} m tall when divided by 100)` : `millimeters (${mm} m when divided by 1000)`
      : D / 100 <= 20 ? `centimeters (${cm} m when divided by 100)` : `millimeters (${mm} m when divided by 1000)`;
    const caveat = skinned ? '' : ' If it really is a building, terrain or a whole level, ignore this.';
    return { largestDimension: d, verdict: 'huge', message: `Largest dimension is ${d} m (glTF units are meters). That is huge${skinned ? ' for a character' : ' for a prop or product'}; it was probably authored in ${guess}.${caveat} Fix: scale it in the exporter, or set the root node scale.` };
  }
  return { largestDimension: d, verdict: 'ok', message: `Largest dimension is ${d} m, a plausible real-world size.` };
}

/**
 * Root nodes whose rotation tips the model's up direction (+Y) by more than 30°: a model that
 * shows up sideways or upside down. Rotations about Y alone (turning to face a direction) are fine.
 */
function tiltedRoots(roots: Node[]): string[] {
  const out: string[] = [];
  for (const n of roots) {
    const [x, y, z, w] = n.getRotation();
    // Rotated +Y = second column of the rotation matrix.
    const up = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
    const tilt = (Math.acos(Math.max(-1, Math.min(1, up[1]))) * 180) / Math.PI;
    if (tilt > 30) {
      const dir = up.map((v) => +v.toFixed(2)).join(', ');
      out.push(`Root node "${n.getName() || '(unnamed)'}" is rotated so the model's up direction points along (${dir}), ${tilt.toFixed(0)}° from +Y: it will look ${tilt > 150 ? 'upside down' : 'tipped over or sideways'}. Check the export axes, or reset that node's rotation.`);
    }
    if (out.length >= 3) break;
  }
  return out;
}

function upAxisGuess(bounds: Analysis['bounds'], roots: Node[]): Analysis['upAxis'] {
  const evidence: string[] = [];
  for (const n of roots) {
    const r = n.getRotation();
    // -90 degrees about X: (x, y, z, w) ≈ (-0.7071, 0, 0, 0.7071)
    if (Math.abs(r[0] + Math.SQRT1_2) < 0.01 && Math.abs(r[3] - Math.SQRT1_2) < 0.01 && Math.abs(r[1]) < 0.01 && Math.abs(r[2]) < 0.01) {
      evidence.push(`root node "${n.getName()}" rotates -90° about X, the usual Z-up to Y-up fix; it renders upright`);
      return { likely: 'y', confidence: 'high', evidence };
    }
  }
  if (!bounds) return { likely: 'unknown', confidence: 'low', evidence: ['no geometry'] };
  const [ex, ey, ez] = bounds.size;
  const D = Math.max(ex, ey, ez);
  const eps = D * 0.02;
  const groundY = Math.abs(bounds.min[1]) <= eps;
  const groundZ = Math.abs(bounds.min[2]) <= eps;
  if (groundY && !groundZ) {
    evidence.push('bottom of the model sits at y = 0');
    return { likely: 'y', confidence: 'high', evidence };
  }
  if (groundZ && !groundY && ez >= ey) {
    evidence.push('bottom of the model sits at z = 0 and it is tallest along Z');
    return { likely: 'z', confidence: 'medium', evidence };
  }
  if (ez > ey * 2 && ez > ex * 1.2) {
    evidence.push(`it is ${(ez / Math.max(ey, 1e-9)).toFixed(1)}x deeper along Z than tall along Y (a standing object exported Z-up looks like this)`);
    return { likely: 'z', confidence: 'low', evidence };
  }
  evidence.push('no strong signal; glTF is Y-up by definition');
  return { likely: 'y', confidence: 'low', evidence };
}

export function summarize(a: Analysis): string {
  const c = a.counts;
  const L: string[] = [];
  L.push(`${a.file.name} (${a.file.format.toUpperCase()}, ${fmtBytes(a.bytes.total)})${a.asset.generator ? ` · generator: ${a.asset.generator}` : ''}`);
  L.push(`Geometry: ${c.triangles.toLocaleString('en-US')} triangles, ${c.vertices.toLocaleString('en-US')} vertices, ${c.meshes} meshes / ${c.primitives} primitives, ~${c.drawCalls} draw calls${c.renderedTriangles !== c.triangles ? `, ${c.renderedTriangles.toLocaleString('en-US')} triangles rendered with instances` : ''}`);
  L.push(`Materials: ${c.materials} · Textures: ${c.textures} (${fmtBytes(a.bytes.textures)} on disk, ~${fmtBytes(a.bytes.textureGpu)} GPU) · Geometry data: ${fmtBytes(a.bytes.geometry)}`);
  if (c.animations || c.skins || c.morphTargets) {
    L.push(`Animation: ${a.animations.map((x) => `"${x.name}" ${x.duration}s`).join(', ') || 'none'}${c.skins ? ` · ${c.skins} skin(s), ${c.joints} joints` : ''}${c.morphTargets ? ` · ${c.morphTargets} morph targets` : ''}`);
  }
  if (a.bounds) L.push(`Bounds: size ${a.bounds.size.map((v) => +v.toPrecision(4)).join(' x ')} m, center (${a.bounds.center.map((v) => +v.toPrecision(4)).join(', ')}). ${a.scale.message}`);
  L.push(`Up axis: ${a.upAxis.likely} (${a.upAxis.confidence} confidence: ${a.upAxis.evidence.join('; ')})`);
  if (a.extensions.used.length) L.push(`Extensions used: ${a.extensions.used.join(', ')}${a.extensions.required.length ? ` · required: ${a.extensions.required.join(', ')}` : ''}`);
  if (a.topology) L.push(a.topology.skipped ? `Topology: not checked (${a.topology.skipped})` : `Topology: ${a.topology.openEdges} open edges, ${a.topology.nonManifoldEdges} non-manifold edges, ${a.topology.degenerateTriangles} degenerate and ${a.topology.duplicateTriangles} duplicate triangles`);
  if (a.warnings.length) L.push('', 'Warnings:', ...a.warnings.map((w) => `- ${w}`));
  if (a.notes.length) L.push('', 'Notes:', ...a.notes.slice(0, 20).map((w) => `- ${w}`), ...(a.notes.length > 20 ? [`- … ${a.notes.length - 20} more`] : []));
  return L.join('\n');
}

type Mat4 = number[];

function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}

function xform(m: Mat4, x: number, y: number, z: number, out: number[]): void {
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
}

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function fromTRS(t: number[], q: number[], s: number[]): Mat4 {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

/** World matrices of each EXT_mesh_gpu_instancing instance on a node, or null when not instanced. */
function instanceMatrices(node: Node, world: Mat4, max = 200_000): Mat4[] | null {
  const ext = node.getExtension('EXT_mesh_gpu_instancing') as unknown as { getAttribute?: (s: string) => { getCount: () => number; getElement: (i: number, t: number[]) => number[] } | null } | null;
  if (!ext?.getAttribute) return null;
  const T = ext.getAttribute('TRANSLATION');
  const R = ext.getAttribute('ROTATION');
  const S = ext.getAttribute('SCALE');
  const n = Math.min(max, T?.getCount() ?? R?.getCount() ?? S?.getCount() ?? 0);
  if (!n) return null;
  const out: Mat4[] = [];
  for (let i = 0; i < n; i++) {
    const t = T ? T.getElement(i, [0, 0, 0]) : [0, 0, 0];
    const q = R ? R.getElement(i, [0, 0, 0, 1]) : [0, 0, 0, 1];
    const s = S ? S.getElement(i, [1, 1, 1]) : [1, 1, 1];
    out.push(mul(world, fromTRS(t, q, s)));
  }
  return out;
}

/** World-space AABB of a scene, posing skinned meshes through their joints. */
export function worldBounds(scene: Scene, maxSkinnedVertices = 2_000_000): { min: number[]; max: number[] } | null {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const p = [0, 0, 0];
  const add = () => {
    for (let k = 0; k < 3; k++) {
      if (p[k] < min[k]) min[k] = p[k];
      if (p[k] > max[k]) max[k] = p[k];
    }
  };
  let budget = maxSkinnedVertices;
  scene.traverse((node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const skin = node.getSkin();
    let jointMats: Mat4[] | null = null;
    if (skin) {
      const ibm = skin.getInverseBindMatrices();
      jointMats = skin.listJoints().map((j, i) => mul(j.getWorldMatrix() as unknown as Mat4, ibm ? (ibm.getElement(i, new Array(16)) as Mat4) : IDENTITY));
    }
    const world = node.getWorldMatrix() as unknown as Mat4;
    const instances = instanceMatrices(node, world);
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos || pos.getCount() === 0) continue;
      const joints = prim.getAttribute('JOINTS_0');
      const weights = prim.getAttribute('WEIGHTS_0');
      if (jointMats && joints && weights && pos.getCount() <= budget) {
        budget -= pos.getCount();
        const v = [0, 0, 0];
        const jv = [0, 0, 0, 0];
        const wv = [0, 0, 0, 0];
        const t = [0, 0, 0];
        for (let i = 0; i < pos.getCount(); i++) {
          pos.getElement(i, v);
          joints.getElement(i, jv);
          weights.getElement(i, wv);
          let sum = 0;
          p[0] = p[1] = p[2] = 0;
          for (let k = 0; k < 4; k++) {
            const w = wv[k];
            const m = jointMats[jv[k]];
            if (!w || !m) continue;
            xform(m, v[0], v[1], v[2], t);
            p[0] += w * t[0];
            p[1] += w * t[1];
            p[2] += w * t[2];
            sum += w;
          }
          if (sum > 0) {
            p[0] /= sum;
            p[1] /= sum;
            p[2] /= sum;
          } else {
            xform(world, v[0], v[1], v[2], p);
          }
          add();
        }
        continue;
      }
      // Unskinned: transform the 8 corners of the accessor's box, once per GPU instance if any.
      const lo = pos.getMinNormalized([]);
      const hi = pos.getMaxNormalized([]);
      for (const m of instances ?? [world]) {
        for (let c = 0; c < 8; c++) {
          xform(m, c & 1 ? hi[0] : lo[0], c & 2 ? hi[1] : lo[1], c & 4 ? hi[2] : lo[2], p);
          add();
        }
      }
    }
  });
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) return null;
  return { min, max };
}
