import { ToolError, fmtBytes, fmtFileSize } from '../config.js';
import type { Units } from '../io/convert.js';
import { loadModel } from '../io/model.js';
import { openSource } from '../io/source.js';
import { browserModelFor } from '../render/prepare.js';
import { DEFAULT_VIEWS, NAMED_VIEWS, encodeAnimation, withRenderSession, type RenderMode, type ViewSpec } from '../render/session.js';
import { analyze } from './analyze.js';
import type { ToolEnv, ToolOutput } from './types.js';

export interface RenderArgs {
  model: string;
  views?: Array<string | { name?: string; azimuth: number; elevation?: number }>;
  size?: number;
  mode?: RenderMode;
  background?: string;
  animation?: { name?: string; index?: number; time?: number };
  turntable?: { frames?: number; size?: number; elevation?: number; fps?: number; format?: 'webp' | 'gif' };
  source_units?: Units;
  source_up?: 'y' | 'z';
  save_to?: string;
  overwrite?: boolean;
}

export function resolveViews(input: RenderArgs['views'], max: number): ViewSpec[] {
  if (!input || input.length === 0) return DEFAULT_VIEWS;
  if (input.length > max) throw new ToolError(`At most ${max} views per call.`, 'bad_input');
  return input.map((v, i) => {
    if (typeof v === 'string') {
      const named = NAMED_VIEWS[v];
      if (!named) throw new ToolError(`Unknown view "${v}". Named views: ${Object.keys(NAMED_VIEWS).join(', ')}; or pass {azimuth, elevation} in degrees.`, 'bad_input');
      return named;
    }
    if (!Number.isFinite(v.azimuth)) throw new ToolError(`View ${i} needs a numeric azimuth (degrees).`, 'bad_input');
    return { name: v.name ?? `az ${v.azimuth}° el ${v.elevation ?? 0}°`, azimuth: v.azimuth, elevation: v.elevation ?? 0 };
  });
}

export function checkColor(c: string | undefined): string | undefined {
  if (c === undefined || c === 'transparent') return c;
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) throw new ToolError(`background must be "#rrggbb" or "transparent", got ${JSON.stringify(c)}`, 'bad_input');
  return c;
}

export async function renderModelTool(env: ToolEnv, args: RenderArgs): Promise<ToolOutput> {
  const L = env.config.limits;
  const size = Math.round(args.size ?? 400);
  if (size < 64 || size > L.maxRenderSize) throw new ToolError(`size must be between 64 and ${L.maxRenderSize}.`, 'bad_input');
  const views = resolveViews(args.views, L.maxViews);
  const background = checkColor(args.background) ?? '#dfe2e6';
  const mode = args.mode ?? 'shaded';
  const tt = args.turntable;
  if (tt && (tt.frames ?? 24) > L.maxTurntableFrames) throw new ToolError(`turntable.frames is limited to ${L.maxTurntableFrames}.`, 'bad_input');
  const ttSize = Math.min(Math.round(tt?.size ?? 320), L.maxRenderSize);

  // Check the output path before spending time on rendering.
  let saveTarget: string | null = null;
  let animTarget: string | null = null;
  if (args.save_to) {
    if (!env.workspace) throw new ToolError('save_to is not available in remote mode; the images are returned inline.', 'remote_no_files');
    if (!/\.png$/i.test(args.save_to)) throw new ToolError('save_to must end in .png (the contact sheet is a PNG).', 'bad_input');
    saveTarget = await env.workspace.resolveOutput(args.save_to, { overwrite: args.overwrite });
    if (tt) animTarget = await env.workspace.resolveOutput(args.save_to.replace(/\.png$/i, '') + (tt.format === 'gif' ? '.gif' : '.webp'), { overwrite: args.overwrite });
  }
  const src = await openSource(args.model, env);
  const model = await loadModel(src, L, { sourceUnits: args.source_units, sourceUp: args.source_up });
  const stats = analyze(model, { treeLimit: 0, topologyMaxTriangles: 0 });
  const bm = await browserModelFor(model);

  const t0 = Date.now();
  const out = await withRenderSession(env.engine, L.requestTimeoutMs, async (s) => {
    const { id, result: loaded } = await s.load(bm);
    if (!loaded.bounds) throw new ToolError('The model loaded but has no visible geometry (empty bounds).', 'empty_model');
    const sheet = await s.views(id, {
      width: size,
      height: size,
      views,
      mode,
      background,
      animation: args.animation ?? null,
      returnViews: false,
    });
    let anim: Buffer | null = null;
    if (tt) {
      const frames = Math.max(4, Math.round(tt.frames ?? 24));
      const el = tt.elevation ?? 15;
      const fr = await s.views(id, {
        width: ttSize,
        height: ttSize,
        views: Array.from({ length: frames }, (_, i) => ({ name: '', azimuth: (360 * i) / frames, elevation: el })),
        mode,
        background: background === 'transparent' ? '#dfe2e6' : background,
        frame: sheet.frame,
        animation: args.animation ?? null,
        sheet: false,
      });
      anim = await encodeAnimation(fr.views, tt.format ?? 'webp', tt.fps ?? 12);
    }
    return { loaded, sheet, anim };
  }, env.signal);

  const images: ToolOutput['images'] = [{ data: out.sheet.sheet!, mimeType: 'image/png' }];
  if (out.anim) images.push({ data: out.anim, mimeType: tt?.format === 'gif' ? 'image/gif' : 'image/webp' });

  const saved: string[] = [];
  if (saveTarget && env.workspace && args.save_to) {
    await env.workspace.writeFile(saveTarget, out.sheet.sheet!);
    saved.push(env.workspace.rel(saveTarget));
    if (out.anim && animTarget) {
      await env.workspace.writeFile(animTarget, out.anim);
      saved.push(env.workspace.rel(animTarget));
    }
  }

  const f = out.sheet.frame;
  const errs = [...new Set(out.loaded.errors.concat(out.sheet.errors))].filter(Boolean);
  const lines = [
    `Rendered ${src.display}: ${views.length} views (${views.map((v) => v.name).join(', ')}) at ${size}x${size}, mode ${mode}, three.js r187 in headless Chromium (SwiftShader), neutral studio environment, auto-framed.`,
    `Model: ${stats.counts.triangles.toLocaleString('en-US')} triangles, ${stats.counts.materials} materials, ${stats.counts.textures} textures, ${fmtFileSize(stats.bytes.total)}. Bounds size ${f.max.map((v, i) => +(v - f.min[i]).toPrecision(4)).join(' x ')}.`,
    out.sheet.animation ? `Pose: animation "${out.sheet.animation.name}" at ${out.sheet.animation.time}s of ${out.sheet.animation.duration}s.` : loaded(out.loaded.animations),
    out.anim ? `Turntable: ${tt?.frames ?? 24} frames, ${tt?.format ?? 'webp'}, ${fmtBytes(out.anim.length)}.` : '',
    stats.warnings.length ? `Warnings: ${stats.warnings.join(' | ')}` : '',
    errs.length ? `Loader messages: ${errs.join(' | ')}` : '',
    saved.length ? `Saved: ${saved.join(', ')}` : '',
    `Took ${((Date.now() - t0) / 1000).toFixed(1)} s.`,
  ].filter(Boolean);
  return {
    text: lines.join('\n'),
    images,
    data: { views: views.map((v) => v.name), size, mode, frame: f, saved, animations: out.loaded.animations },
  };
}

function loaded(anims: Array<{ name: string; duration: number }>): string {
  return anims.length ? `Animations (shown in bind pose; pass animation.name/time to pose): ${anims.map((a) => `"${a.name}" ${a.duration.toFixed(2)}s`).join(', ')}` : '';
}
