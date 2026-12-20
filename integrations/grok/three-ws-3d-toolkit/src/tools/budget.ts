import { fmtBytes, fmtFileSize } from '../config.js';
import type { Analysis } from './analyze.js';

export type BudgetName = 'mobile-web' | 'desktop-web' | 'ar-quick-look' | 'ar-scene-viewer' | 'vr-quest';

export interface Budget {
  name: BudgetName;
  title: string;
  /** Where the numbers come from. */
  sources: string[];
  maxTriangles: number;
  maxFileBytes?: number;
  maxDrawCalls?: number;
  maxMaterials?: number;
  maxTextureSize: number;
  maxTextureGpuBytes?: number;
  maxJoints?: number;
  maxAnimationSeconds?: number;
  allowMorphTargets?: boolean;
  allowVertexColors?: boolean;
  /** Extensions the target runtime can read. Undefined = anything three.js reads. */
  allowedExtensions?: string[];
  notes: string[];
}

const MB = 1024 * 1024;

export const BUDGETS: Record<BudgetName, Budget> = {
  'mobile-web': {
    name: 'mobile-web',
    title: 'Mobile web (mid-range phone, three.js / model-viewer)',
    sources: [
      'Toolkit default. No standards body publishes a mobile-web 3D budget; these numbers follow Google Scene Viewer (100k triangles, 2048 px textures, 10 MB) as the mobile baseline, and keep transfer size close to a typical page weight.',
      'https://developers.google.com/ar/develop/scene-viewer#3d_model_requirements',
    ],
    maxTriangles: 100_000,
    maxFileBytes: 5 * MB,
    maxDrawCalls: 50,
    maxMaterials: 20,
    maxTextureSize: 2048,
    maxTextureGpuBytes: 64 * MB,
    maxJoints: 128,
    notes: ['Assumes one hero model per page. Divide by the number of models shown at once.'],
  },
  'desktop-web': {
    name: 'desktop-web',
    title: 'Desktop web (integrated GPU laptop, three.js)',
    sources: [
      'Toolkit default, sized for integrated laptop GPUs at 60 fps with one model in view. No official spec exists.',
    ],
    maxTriangles: 1_000_000,
    maxFileBytes: 25 * MB,
    maxDrawCalls: 300,
    maxMaterials: 64,
    maxTextureSize: 4096,
    maxTextureGpuBytes: 256 * MB,
    notes: ['Download size still matters on desktop: every MB is time to first frame.'],
  },
  'ar-quick-look': {
    name: 'ar-quick-look',
    title: 'Apple AR Quick Look (iOS, via USDZ)',
    sources: [
      'Apple WWDC 2018 "Integrating Apps and Content with AR Quick Look": 100K polygons, one set of 2048x2048 textures, 10 seconds of animation. Reconfirmed on the Apple Developer Forums in 2021.',
      'https://developer.apple.com/videos/play/wwdc2018/603/',
    ],
    maxTriangles: 100_000,
    maxFileBytes: 10 * MB,
    maxTextureSize: 2048,
    maxAnimationSeconds: 10,
    maxMaterials: 10,
    notes: [
      'Quick Look reads USDZ, not glTF. <model-viewer> converts the GLB to USDZ in the browser when ios-src is not set; that conversion keeps meshes, PBR materials and textures but not every glTF extension.',
      'Apple gives no hard file size limit; 10 MB is a practical ceiling for a fast tap-to-AR.',
    ],
  },
  'ar-scene-viewer': {
    name: 'ar-scene-viewer',
    title: 'Google Scene Viewer (Android AR)',
    sources: ['https://developers.google.com/ar/develop/scene-viewer#3d_model_requirements'],
    maxTriangles: 100_000,
    maxFileBytes: 10 * MB,
    maxMaterials: 10,
    maxTextureSize: 2048,
    maxJoints: 254,
    allowMorphTargets: false,
    allowVertexColors: false,
    allowedExtensions: ['KHR_materials_unlit', 'KHR_texture_transform', 'KHR_materials_pbrSpecularGlossiness'],
    notes: [
      'Google: "The recommended limit is 100,000 triangles"; 30k to 50k is ideal. 10 MB recommended, 15 MB is the validator maximum. 254 bones and 4 weights per vertex are hard limits. Only the first animation plays.',
      'Scene Viewer documents no support for Draco, meshopt, KTX2 or WebP. Use the "ar" optimize preset, which avoids them.',
    ],
  },
  'vr-quest': {
    name: 'vr-quest',
    title: 'Standalone VR (Meta Quest 2 baseline, whole scene per frame)',
    sources: [
      'Meta, "Device-specific optimization (Quest 3 vs Quest 2)": under 100 draw calls and 750K triangles per frame on Quest 2; under 200 and 1.5M on Quest 3.',
      'https://developers.meta.com/vr/resources/device-optimization-comparison/',
    ],
    maxTriangles: 750_000,
    maxDrawCalls: 100,
    maxTextureSize: 2048,
    maxTextureGpuBytes: 256 * MB,
    maxFileBytes: 50 * MB,
    notes: ['These are whole-scene budgets. One model should use a fraction of them. Quest 3 allows about twice as much.'],
  },
};

export interface BudgetLine {
  metric: string;
  actual: string;
  limit: string;
  over: boolean;
  fix?: string;
}

export interface BudgetResult {
  budget: Budget;
  pass: boolean;
  over: BudgetLine[];
  ok: BudgetLine[];
}

const n = (v: number) => v.toLocaleString('en-US');

export function checkBudget(a: Analysis, name: BudgetName): BudgetResult {
  const b = BUDGETS[name];
  const lines: BudgetLine[] = [];
  const add = (metric: string, actual: number, limit: number | undefined, fmt: (v: number) => string, fix: string) => {
    if (limit === undefined) return;
    lines.push({ metric, actual: fmt(actual), limit: fmt(limit), over: actual > limit, fix: actual > limit ? fix : undefined });
  };
  add('triangles (rendered, with instances)', a.counts.renderedTriangles, b.maxTriangles, n, `Simplify: optimize_model with preset "${name === 'desktop-web' ? 'web' : name.startsWith('ar') ? 'ar' : 'mobile'}" (meshoptimizer simplification), or bake detail into a normal map.`);
  add('file size (with all resources)', a.bytes.total, b.maxFileBytes, fmtFileSize, 'optimize_model: compress geometry (meshopt) and textures (WebP), resize textures.');
  add('draw calls (approx.)', a.counts.drawCalls, b.maxDrawCalls, n, 'Merge meshes that share a material (glTF-Transform join/flatten), reduce material count, or use instancing for repeated meshes.');
  add('materials', a.counts.materials, b.maxMaterials, n, 'Merge materials into a texture atlas in the DCC tool; dedupe identical materials (optimize_model does).');
  const largest = a.textures.reduce((m, t) => Math.max(m, t.width, t.height), 0);
  add('largest texture side (px)', largest, b.maxTextureSize, n, `Resize textures to ${b.maxTextureSize} px or less (optimize_model resizes).`);
  add('texture GPU memory (est.)', a.bytes.textureGpu, b.maxTextureGpuBytes, fmtBytes, 'Smaller textures, fewer unique textures, or KTX2/Basis compression (about 4-8x less GPU memory).');
  add('skeleton joints', a.counts.joints, b.maxJoints, n, 'Remove helper/twist bones or split the rig.');
  const longest = a.animations.reduce((m, x) => Math.max(m, x.duration), 0);
  add('longest animation (s)', longest, b.maxAnimationSeconds, (v) => v.toFixed(1), 'Trim the clip or split it.');
  if (b.allowMorphTargets === false) {
    lines.push({ metric: 'morph targets', actual: n(a.counts.morphTargets), limit: 'not supported', over: a.counts.morphTargets > 0, fix: a.counts.morphTargets > 0 ? 'Remove morph targets (blend shapes) or bake them into a skeletal animation.' : undefined });
  }
  if (b.allowVertexColors === false) {
    const vc = a.meshes.some((m) => m.primitives.some((p) => p.attributes.includes('COLOR_0')));
    lines.push({ metric: 'vertex colors', actual: vc ? 'present' : 'none', limit: 'not supported', over: vc, fix: vc ? 'Bake vertex colors into a texture.' : undefined });
  }
  if (b.allowedExtensions) {
    const bad = a.extensions.used.filter((e) => !b.allowedExtensions!.includes(e));
    lines.push({ metric: 'glTF extensions', actual: bad.length ? bad.join(', ') : 'none outside the allowed set', limit: b.allowedExtensions.join(', '), over: bad.length > 0, fix: bad.length ? 'Re-export without these extensions; optimize_model preset "ar" writes plain PNG/JPEG and uncompressed geometry.' : undefined });
  }
  return { budget: b, pass: lines.every((l) => !l.over), over: lines.filter((l) => l.over), ok: lines.filter((l) => !l.over) };
}

export function summarizeBudget(r: BudgetResult, file: string): string {
  const L = [`${r.pass ? 'PASS' : 'OVER BUDGET'}: ${file} against "${r.budget.name}" — ${r.budget.title}`];
  if (r.over.length) {
    L.push('', 'Over:');
    for (const l of r.over) L.push(`- ${l.metric}: ${l.actual} (limit ${l.limit}). Fix: ${l.fix}`);
  }
  if (r.ok.length) {
    L.push('', 'Within budget:');
    for (const l of r.ok) L.push(`- ${l.metric}: ${l.actual} (limit ${l.limit})`);
  }
  L.push('', 'Notes:', ...r.budget.notes.map((x) => `- ${x}`), 'Sources:', ...r.budget.sources.map((x) => `- ${x}`));
  return L.join('\n');
}
