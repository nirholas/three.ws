import path from 'node:path';
import type { Document, Transform } from '@gltf-transform/core';
import { dedup, draco, flatten, instance, join, meshopt, prune, quantize, resample, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { ToolError, fmtBytes, fmtFileSize } from '../config.js';
import { getIO } from '../io/gltf.js';
import { loadModel, type LoadedModel } from '../io/model.js';
import { bytesSource, openSource } from '../io/source.js';
import { changedFraction, composeGrid, diffImage, hexToRgb, ssim, toRaw } from '../render/image.js';
import { browserModelFor } from '../render/prepare.js';
import { DEFAULT_VIEWS, withRenderSession } from '../render/session.js';
import { analyze, primitiveTriangles } from './analyze.js';
import { statsDiff, statsTable } from './compare.js';
import type { ToolEnv, ToolOutput } from './types.js';


/** What a page must add to load a file with these required extensions (no setup: webp, quantization). */
export function decoderNote(required: string[]): string {
  const three: string[] = [];
  if (required.includes('EXT_meshopt_compression') || required.includes('KHR_meshopt_compression')) {
    three.push("loader.setMeshoptDecoder(MeshoptDecoder) (import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js')");
  }
  if (required.includes('KHR_draco_mesh_compression')) {
    three.push("loader.setDRACOLoader(new DRACOLoader().setDecoderPath(<three>/examples/jsm/libs/draco/gltf/))");
  }
  if (required.includes('KHR_texture_basisu')) {
    three.push('loader.setKTX2Loader(new KTX2Loader().setTranscoderPath(<three>/examples/jsm/libs/basis/).detectSupport(renderer))');
  }
  const head = `The output requires: ${required.join(', ')}.`;
  if (!three.length) return `${head} three.js, model-viewer and Babylon.js load it with no extra setup.`;
  const meshopt = required.includes('EXT_meshopt_compression') || required.includes('KHR_meshopt_compression');
  const mv = meshopt
    ? ' model-viewer has no meshopt decoder of its own: set self.ModelViewerElement = { meshoptDecoderLocation: ... } before it loads.'
    : ' model-viewer fetches the Draco and KTX2 decoders itself.';
  return `${head} A three.js GLTFLoader needs ${three.join(' and ')} before load(), or it rejects the file and the page shows nothing. drei useGLTF wires meshopt and Draco itself.${mv} generate_embed writes the setup for any target.`;
}

export type Preset = 'web' | 'mobile' | 'ar' | 'custom';

export interface CustomSteps {
  dedup?: boolean;
  prune?: boolean;
  weld?: boolean;
  join?: boolean;
  instance?: boolean;
  simplify_ratio?: number;
  simplify_error?: number;
  compression?: 'none' | 'meshopt' | 'draco' | 'quantize';
  texture_format?: 'keep' | 'webp' | 'jpeg' | 'png' | 'avif';
  texture_max_size?: number;
  texture_quality?: number;
}

export interface OptimizeArgs {
  model: string;
  preset?: Preset;
  output?: string;
  overwrite?: boolean;
  custom?: CustomSteps;
  min_ssim?: number;
  on_regression?: 'refuse' | 'warn';
  size?: number;
}

const PRESETS: Record<Exclude<Preset, 'custom'>, Required<Omit<CustomSteps, 'simplify_ratio'>> & { simplify_ratio?: number; triangle_budget?: number }> = {
  web: { dedup: true, prune: true, weld: true, join: false, instance: true, simplify_error: 0.001, compression: 'meshopt', texture_format: 'webp', texture_max_size: 2048, texture_quality: 85 },
  mobile: { dedup: true, prune: true, weld: true, join: true, instance: true, simplify_ratio: 0.5, simplify_error: 0.002, compression: 'meshopt', texture_format: 'webp', texture_max_size: 1024, texture_quality: 80 },
  ar: { dedup: true, prune: true, weld: true, join: true, instance: false, simplify_error: 0.002, compression: 'none', texture_format: 'keep', texture_max_size: 2048, texture_quality: 85, triangle_budget: 100_000 },
};

export const DEFAULT_MIN_SSIM: Record<Preset, number> = { web: 0.97, ar: 0.97, mobile: 0.93, custom: 0.95 };

function disposeExtension(doc: Document, name: string): boolean {
  const ext = doc.getRoot().listExtensionsUsed().find((e) => e.extensionName === name);
  if (ext) {
    ext.dispose();
    return true;
  }
  return false;
}

function countTriangles(doc: Document): number {
  let t = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) t += primitiveTriangles(p);
  return t;
}

/** Build and run the glTF-Transform pipeline. Returns a description of each step. */
export async function runPipeline(doc: Document, preset: Preset, custom: CustomSteps = {}): Promise<string[]> {
  const base = preset === 'custom' ? { dedup: true, prune: true, weld: true, compression: 'none' as const, texture_format: 'keep' as const } : PRESETS[preset];
  const s = { ...base, ...custom } as CustomSteps & { triangle_budget?: number };
  const steps: string[] = [];
  const transforms: Transform[] = [];
  const hasSkins = doc.getRoot().listSkins().length > 0;
  const hasMorphs = doc.getRoot().listMeshes().some((m) => m.listPrimitives().some((p) => p.listTargets().length > 0));

  // Existing geometry compression is decoded on read; drop the old extension so it is not re-applied blindly.
  const hadDraco = disposeExtension(doc, 'KHR_draco_mesh_compression');
  const hadMeshopt = disposeExtension(doc, 'EXT_meshopt_compression');
  if (hadDraco) steps.push('decoded existing Draco compression');
  if (hadMeshopt) steps.push('decoded existing meshopt compression');

  if (s.dedup) {
    transforms.push(dedup());
    steps.push('dedup (merge identical accessors, materials, meshes, textures)');
  }
  // three.js draws transmission/volume materials wrong on InstancedMesh (the transmission pass
  // and the volume thickness use the object's matrix, not the instance's). Found by the proof on
  // ABeautifulGame, whose glass pawn caps changed; with instancing off every view matched. When the
  // model has such materials, instancing is skipped for the whole model. (Un-sharing just those
  // meshes was tried and broke quantization; see docs/BUILD-NOTES.md, Review summary, pass 4.)
  const refractive = doc
    .getRoot()
    .listMaterials()
    .some((m) => m.listExtensions().some((e) => /^KHR_materials_(transmission|volume|diffuse_transmission)$/.test(e.extensionName)));
  if (s.instance && !hasSkins && refractive) {
    steps.push('instance skipped: the model has transmission/volume materials, which three.js renders wrong when instanced');
  } else if (s.instance && !hasSkins) {
    transforms.push(instance({ min: 5 }));
    steps.push('instance (GPU instancing for meshes repeated 5+ times)');
  }
  if (s.join && !hasSkins && !hasMorphs && doc.getRoot().listAnimations().length === 0) {
    transforms.push(flatten(), join());
    steps.push('flatten + join (merge meshes that share a material: fewer draw calls)');
  }
  if (s.weld) {
    transforms.push(weld());
    steps.push('weld (merge identical vertices, add indices)');
  }
  if (doc.getRoot().listAnimations().length) {
    transforms.push(resample());
    steps.push('resample (drop redundant animation keyframes)');
  }
  let ratio = s.simplify_ratio;
  if (s.triangle_budget) {
    const tris = countTriangles(doc);
    if (tris > s.triangle_budget) ratio = Math.min(ratio ?? 1, s.triangle_budget / tris);
  }
  if (ratio !== undefined && ratio < 1) {
    await MeshoptSimplifier.ready;
    transforms.push(simplify({ simplifier: MeshoptSimplifier, ratio, error: s.simplify_error ?? 0.001 }));
    steps.push(`simplify (meshoptimizer, keep ~${Math.round(ratio * 100)}% of triangles, max error ${((s.simplify_error ?? 0.001) * 100).toFixed(2)}% of size)`);
  }
  if (s.prune !== false) {
    transforms.push(prune({ keepAttributes: false, keepLeaves: false }));
    steps.push('prune (remove unused nodes, materials, textures, attributes)');
  }
  await doc.transform(...transforms);

  // Textures.
  const fmt = s.texture_format ?? 'keep';
  const max = s.texture_max_size;
  if (doc.getRoot().listTextures().length && (fmt !== 'keep' || max)) {
    const ktx2 = doc.getRoot().listTextures().filter((t) => t.getMimeType() === 'image/ktx2').length;
    if (ktx2) steps.push(`left ${ktx2} KTX2 texture(s) unchanged (GPU-compressed already; cannot be re-encoded here)`);
    const target = fmt === 'keep' ? undefined : fmt;
    const resize: [number, number] | undefined = max ? [max, max] : undefined;
    const q = s.texture_quality ?? 85;
    if (target === 'webp' || target === 'avif') {
      // Color textures lossy; normal maps near-lossless (lossy artifacts show up as bumps).
      await doc.transform(
        textureCompress({ encoder: sharp, targetFormat: target, resize, quality: q, formats: /^image\/(png|jpeg|webp|avif)$/, slots: /^(?!normalTexture).*$/ }),
        textureCompress({ encoder: sharp, targetFormat: target, resize, quality: Math.max(q, 95), formats: /^image\/(png|jpeg|webp|avif)$/, slots: /^normalTexture$/ }),
      );
    } else {
      await doc.transform(textureCompress({ encoder: sharp, targetFormat: target, resize, quality: q, formats: /^image\/(png|jpeg|webp|avif)$/ }));
    }
    steps.push(`textures → ${target ?? 'same format'}${max ? `, max ${max}px` : ''}${target === 'webp' || target === 'avif' || target === 'jpeg' ? `, quality ${q}` : ''}`);
    if (target === 'png' || target === 'jpeg' || fmt === 'keep') {
      if (!doc.getRoot().listTextures().some((t) => t.getMimeType() === 'image/webp')) disposeExtension(doc, 'EXT_texture_webp');
      if (!doc.getRoot().listTextures().some((t) => t.getMimeType() === 'image/avif')) disposeExtension(doc, 'EXT_texture_avif');
    }
  }
  if (preset === 'ar') {
    // Scene Viewer documents no support for WebP/AVIF: convert those back to PNG.
    const modern = doc.getRoot().listTextures().filter((t) => t.getMimeType() === 'image/webp' || t.getMimeType() === 'image/avif');
    if (modern.length) {
      await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'png', formats: /^image\/(webp|avif)$/ }));
      disposeExtension(doc, 'EXT_texture_webp');
      disposeExtension(doc, 'EXT_texture_avif');
      steps.push(`converted ${modern.length} WebP/AVIF texture(s) to PNG for AR viewers`);
    }
  }

  // Geometry compression last.
  switch (s.compression) {
    case 'meshopt':
      await MeshoptEncoder.ready;
      await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
      steps.push('meshopt compression (EXT_meshopt_compression + KHR_mesh_quantization)');
      break;
    case 'draco':
      await doc.transform(draco({ method: 'edgebreaker' }));
      steps.push('Draco compression (KHR_draco_mesh_compression)');
      break;
    case 'quantize':
      await doc.transform(quantize());
      steps.push('quantize (KHR_mesh_quantization)');
      break;
    default:
      break;
  }
  return steps;
}

export async function optimizeModelTool(env: ToolEnv, args: OptimizeArgs): Promise<ToolOutput> {
  const L = env.config.limits;
  const preset = args.preset ?? 'web';
  const minSsim = args.min_ssim ?? DEFAULT_MIN_SSIM[preset];
  const onRegression = args.on_regression ?? 'refuse';
  const size = Math.round(args.size ?? 320);
  if (size < 64 || size > L.maxRenderSize) throw new ToolError(`size must be between 64 and ${L.maxRenderSize}.`, 'bad_input');
  if (args.custom?.texture_max_size !== undefined && args.custom.texture_max_size > 8192) throw new ToolError('texture_max_size is at most 8192.', 'bad_input');

  const src = await openSource(args.model, env);
  const before: LoadedModel = await loadModel(src, L);
  if (before.gltf?.missing.length) {
    throw new ToolError(`Cannot optimize: ${before.gltf.missing.map((m) => `${m.kind} "${m.uri}" is missing`).join('; ')}. Fix the paths first; otherwise the output would bake in a blank texture.`, 'missing_resource');
  }
  const statsBefore = analyze(before, { treeLimit: 0, topologyMaxTriangles: 0 });

  // Work on a separate copy of the document so `before` stays intact for rendering.
  const work = await loadModel(src, L);
  const t0 = Date.now();
  if (env.signal?.aborted) throw new ToolError('Cancelled.', 'cancelled');
  const steps = await runPipeline(work.doc, preset, args.custom);
  if (env.signal?.aborted) throw new ToolError('Cancelled.', 'cancelled');
  // Draco is decoded before the pipeline sees the document (in an isolated process).
  if (before.facts.extensionsUsed.includes('KHR_draco_mesh_compression')) steps.unshift('decoded existing Draco compression');
  const io = await getIO();
  const outBytes = await io.writeBinary(work.doc);
  const optMs = Date.now() - t0;

  // Re-read the output exactly as a consumer would, for stats.
  const afterSrc = bytesSource('optimized.glb', outBytes);
  const after = await loadModel(afterSrc, L);
  const statsAfter = analyze(after, { treeLimit: 0, topologyMaxTriangles: 0 });

  // Visual proof: same cameras (framed to the original), same lighting, before and after.
  const views = DEFAULT_VIEWS;
  const bmBefore = await browserModelFor(before);
  const proof = await withRenderSession(env.engine, L.requestTimeoutMs, async (s) => {
    const A = await s.load(bmBefore);
    const B = await s.load({ kind: 'bytes', name: 'optimized.glb', bytes: outBytes });
    if (!A.result.bounds) throw new ToolError('The original model has no visible geometry.', 'empty_model');
    const common = { width: size, height: size, views, mode: 'shaded' as const, background: '#dfe2e6', sheet: false, frame: A.result.bounds };
    const ra = await s.views(A.id, common);
    const rb = await s.views(B.id, common);
    const scores: Array<{ view: string; ssim: number; changed: number }> = [];
    const rows: Buffer[][] = [];
    for (let i = 0; i < views.length; i++) {
      const x = await toRaw(ra.views[i]);
      const y = await toRaw(rb.views[i]);
      const bg = hexToRgb('#dfe2e6');
      scores.push({ view: views[i].name, ssim: ssim(x, y, { background: bg }), changed: changedFraction(x, y, 16, bg) });
      rows.push([ra.views[i], rb.views[i], await diffImage(x, y)]);
    }
    const grid = await composeGrid(s.page, {
      rows,
      cellWidth: size,
      cellHeight: size,
      title: `optimize_model preset "${preset}": ${fmtBytes(statsBefore.bytes.total)} → ${fmtBytes(outBytes.byteLength)}`,
      colLabels: ['before', 'after', 'difference (red)'],
      rowLabels: views.map((v, i) => `${v.name}\nSSIM ${scores[i].ssim.toFixed(4)}\n${(scores[i].changed * 100).toFixed(2)}% changed`),
    });
    return { scores, grid, errors: [...new Set([...ra.errors, ...rb.errors])] };
  }, env.signal);

  const worst = proof.scores.reduce((m, x) => (x.ssim < m.ssim ? x : m), proof.scores[0]);
  const regressed = worst.ssim < minSsim;
  const table = statsTable(statsDiff(statsBefore, statsAfter), 'before', 'after');
  const reduction = 1 - outBytes.byteLength / statsBefore.bytes.total;
  const lines: string[] = [];
  const verdict = regressed
    ? `VISUAL REGRESSION: view "${worst.view}" has SSIM ${worst.ssim.toFixed(4)}, below min_ssim ${minSsim}.`
    : `No visible regression: every view has SSIM ≥ ${minSsim} (worst: ${worst.view} ${worst.ssim.toFixed(4)}).`;

  let written: string | null = null;
  const blobs: ToolOutput['blobs'] = [];
  const keep = !regressed || onRegression === 'warn';
  if (keep) {
    if (env.workspace) {
      const base = src.name.replace(/\.[^.]+$/, '');
      const outRel = args.output ?? path.join((src.absPath ? path.dirname(env.workspace.rel(src.absPath)) : '.'), `${base}.${preset}.glb`);
      const isInput = src.absPath && path.resolve(env.workspace.root, outRel) === src.absPath;
      if (isInput && !args.overwrite) throw new ToolError('output would replace the input model. Choose another output path, or pass overwrite: true.', 'exists');
      const target = await env.workspace.resolveOutput(outRel, { overwrite: args.overwrite });
      if (env.signal?.aborted) throw new ToolError('Cancelled before the output was written.', 'cancelled');
      await env.workspace.writeFile(target, outBytes);
      written = env.workspace.rel(target);
    } else {
      blobs.push({ uri: `file:///${src.name.replace(/\.[^.]+$/, '')}.${preset}.glb`, mimeType: 'model/gltf-binary', data: Buffer.from(outBytes) });
    }
  }

  lines.push(
    `${regressed ? (keep ? 'WARNING: ' : 'REFUSED: ') : ''}Optimized ${src.display} with preset "${preset}": ${fmtFileSize(statsBefore.bytes.total)} → ${fmtFileSize(outBytes.byteLength)} (${reduction >= 0 ? '-' : '+'}${Math.abs(reduction * 100).toFixed(1)}%), triangles rendered ${statsBefore.counts.renderedTriangles.toLocaleString('en-US')} → ${statsAfter.counts.renderedTriangles.toLocaleString('en-US')}, texture GPU memory ${fmtBytes(statsBefore.bytes.textureGpu)} → ${fmtBytes(statsAfter.bytes.textureGpu)}.`,
    verdict,
    `SSIM per view, over the object's pixels (1 = identical): ${proof.scores.map((x) => `${x.view} ${x.ssim.toFixed(4)}`).join(', ')}.`,
    written ? `Wrote ${written} (the input was not modified${args.overwrite && written === env.workspace?.rel(src.absPath ?? '') ? '; it was overwritten as requested' : ''}).` : blobs.length ? 'The optimized GLB is attached below (on the hosted server: a download link).' : `Output discarded because of the regression. Retry with a gentler setting (e.g. preset "web", a higher simplify_ratio, larger texture_max_size), or on_regression: "warn" to keep it anyway.`,
    reduction < 0.02 && !regressed ? 'Note: almost no size gain; the model was already optimized.' : '',
    `Steps: ${steps.join('; ')}.`,
    `Pipeline took ${(optMs / 1000).toFixed(1)} s.`,
    '',
    table,
    proof.errors.length ? `\nRenderer messages: ${proof.errors.join(' | ')}` : '',
    statsAfter.extensions.required.length ? `\n${decoderNote(statsAfter.extensions.required)}` : '',
  );
  return {
    text: lines.filter((x) => x !== '').join('\n'),
    images: [{ data: proof.grid, mimeType: 'image/png' }],
    blobs,
    data: {
      preset,
      regressed,
      kept: keep,
      output: written,
      bytesBefore: statsBefore.bytes.total,
      bytesAfter: outBytes.byteLength,
      trianglesBefore: statsBefore.counts.renderedTriangles,
      trianglesAfter: statsAfter.counts.renderedTriangles,
      textureGpuBefore: statsBefore.bytes.textureGpu,
      textureGpuAfter: statsAfter.bytes.textureGpu,
      ssim: proof.scores,
      minSsim,
      steps,
    },
  };
}

