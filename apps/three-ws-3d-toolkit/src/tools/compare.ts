import { ToolError, fmtBytes } from '../config.js';
import { loadModel } from '../io/model.js';
import { openSource } from '../io/source.js';
import { changedFraction, composeGrid, diffImage, hexToRgb, ssim, toRaw } from '../render/image.js';
import { browserModelFor } from '../render/prepare.js';
import { withRenderSession, type Frame, type RenderMode } from '../render/session.js';
import { analyze, type Analysis } from './analyze.js';
import { checkColor, resolveViews } from './render.js';
import type { ToolEnv, ToolOutput } from './types.js';

export interface CompareArgs {
  a: string;
  b: string;
  views?: Array<string | { name?: string; azimuth: number; elevation?: number }>;
  size?: number;
  mode?: RenderMode;
  background?: string;
  framing?: 'shared' | 'each';
}

export function unionFrame(a: Frame, b: Frame): Frame {
  const min = a.min.map((v, i) => Math.min(v, b.min[i]));
  const max = a.max.map((v, i) => Math.max(v, b.max[i]));
  const center = min.map((v, i) => (v + max[i]) / 2);
  const radius = Math.hypot(...max.map((v, i) => v - min[i])) / 2;
  return { min, max, center, radius };
}

export interface StatRow {
  metric: string;
  a: string;
  b: string;
  change: string;
}

export function statsDiff(a: Analysis, b: Analysis): StatRow[] {
  const rows: StatRow[] = [];
  const num = (metric: string, x: number, y: number, fmt: (v: number) => string = (v) => v.toLocaleString('en-US')) => {
    const pct = x === 0 ? (y === 0 ? '0%' : 'new') : `${y >= x ? '+' : ''}${(((y - x) / x) * 100).toFixed(1)}%`;
    rows.push({ metric, a: fmt(x), b: fmt(y), change: x === y ? '=' : pct });
  };
  num('file size', a.bytes.total, b.bytes.total, fmtBytes);
  num('triangles (rendered, with instances)', a.counts.renderedTriangles, b.counts.renderedTriangles);
  num('vertices', a.counts.vertices, b.counts.vertices);
  num('draw calls', a.counts.drawCalls, b.counts.drawCalls);
  num('meshes', a.counts.meshes, b.counts.meshes);
  num('materials', a.counts.materials, b.counts.materials);
  num('textures', a.counts.textures, b.counts.textures);
  num('texture bytes', a.bytes.textures, b.bytes.textures, fmtBytes);
  num('texture GPU memory', a.bytes.textureGpu, b.bytes.textureGpu, fmtBytes);
  num('geometry bytes', a.bytes.geometry, b.bytes.geometry, fmtBytes);
  num('animations', a.counts.animations, b.counts.animations);
  num('joints', a.counts.joints, b.counts.joints);
  num('morph targets', a.counts.morphTargets, b.counts.morphTargets);
  const size = (x: Analysis) => (x.bounds ? x.bounds.size.map((v) => +v.toPrecision(4)).join(' x ') : 'n/a');
  rows.push({ metric: 'bounds size', a: size(a), b: size(b), change: size(a) === size(b) ? '=' : 'differs' });
  const ext = (x: Analysis) => x.extensions.used.join(', ') || 'none';
  rows.push({ metric: 'extensions', a: ext(a), b: ext(b), change: ext(a) === ext(b) ? '=' : 'differs' });
  return rows;
}

export function statsTable(rows: StatRow[], la = 'A', lb = 'B'): string {
  return [`| metric | ${la} | ${lb} | change |`, '|---|---|---|---|', ...rows.map((r) => `| ${r.metric} | ${r.a} | ${r.b} | ${r.change} |`)].join('\n');
}

export async function compareModelsTool(env: ToolEnv, args: CompareArgs): Promise<ToolOutput> {
  const L = env.config.limits;
  const size = Math.round(args.size ?? 320);
  if (size < 64 || size > L.maxRenderSize) throw new ToolError(`size must be between 64 and ${L.maxRenderSize}.`, 'bad_input');
  const views = resolveViews(args.views ?? ['front', 'right', 'top', 'three-quarter'], L.maxViews);
  const background = checkColor(args.background) ?? '#dfe2e6';
  const framing = args.framing ?? 'shared';
  const [ma, mb] = await Promise.all([
    openSource(args.a, env).then((s) => loadModel(s, L)),
    openSource(args.b, env).then((s) => loadModel(s, L)),
  ]);
  const sa = analyze(ma, { treeLimit: 0, topologyMaxTriangles: 0 });
  const sb = analyze(mb, { treeLimit: 0, topologyMaxTriangles: 0 });
  const [ba, bb] = await Promise.all([browserModelFor(ma), browserModelFor(mb)]);

  const result = await withRenderSession(env.engine, L.requestTimeoutMs, async (s) => {
    const A = await s.load(ba);
    const B = await s.load(bb);
    if (!A.result.bounds || !B.result.bounds) throw new ToolError('One of the models has no visible geometry.', 'empty_model');
    const shared = framing === 'shared' ? unionFrame(A.result.bounds, B.result.bounds) : undefined;
    const common = { width: size, height: size, views, mode: args.mode ?? 'shaded', background, sheet: false };
    const ra = await s.views(A.id, { ...common, frame: shared });
    const rb = await s.views(B.id, { ...common, frame: shared });
    const scores: Array<{ view: string; ssim: number; changed: number }> = [];
    const rows: Array<Array<Buffer | null>> = [];
    for (let i = 0; i < views.length; i++) {
      if (shared) {
        const x = await toRaw(ra.views[i]);
        const y = await toRaw(rb.views[i]);
        const bgc = background === 'transparent' ? hexToRgb('#ffffff') : hexToRgb(background);
        scores.push({ view: views[i].name, ssim: ssim(x, y, { background: bgc }), changed: changedFraction(x, y, 16, bgc) });
        rows.push([ra.views[i], rb.views[i], await diffImage(x, y)]);
      } else {
        rows.push([ra.views[i], rb.views[i]]);
      }
    }
    const grid = await composeGrid(s.page, {
      rows,
      cellWidth: size,
      cellHeight: size,
      colLabels: shared ? [`A: ${ma.source.name}`, `B: ${mb.source.name}`, 'difference (red)'] : [`A: ${ma.source.name}`, `B: ${mb.source.name}`],
      rowLabels: views.map((v, i) => (shared ? `${v.name}\nSSIM ${scores[i].ssim.toFixed(4)}` : v.name)),
    });
    return { grid, scores };
  }, env.signal);

  const table = statsTable(statsDiff(sa, sb), 'A', 'B');
  const text = [
    `Compared A = ${ma.source.display} and B = ${mb.source.display} from ${views.length} views (${framing === 'shared' ? 'same cameras, framed to both' : 'each framed to itself'}).`,
    result.scores.length ? `Visual similarity (SSIM over object pixels, 1 = identical): ${result.scores.map((x) => `${x.view} ${x.ssim.toFixed(4)} (${(x.changed * 100).toFixed(2)}% of object pixels changed)`).join(', ')}` : '',
    '',
    table,
  ]
    .filter((x) => x !== '')
    .join('\n');
  return { text, images: [{ data: result.grid, mimeType: 'image/png' }], data: { ssim: result.scores, stats: statsDiff(sa, sb) } };
}
