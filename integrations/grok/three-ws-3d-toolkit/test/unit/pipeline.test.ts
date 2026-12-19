import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { getIO } from '../../src/io/gltf.js';
import { loadModel } from '../../src/io/model.js';
import { bytesSource, openSource } from '../../src/io/source.js';
import { RenderEngine } from '../../src/render/engine.js';
import { analyze } from '../../src/tools/analyze.js';
import { convertModelTool } from '../../src/tools/convert.js';
import { decoderNote, runPipeline } from '../../src/tools/optimize.js';
import { FIXTURES, fixtureContext, tmpWorkspace } from '../helpers.js';

const ctx = fixtureContext();

async function optimizeBytes(p: string, preset: 'web' | 'mobile' | 'ar') {
  const m = await loadModel(await openSource(p, ctx), ctx.config.limits);
  const steps = await runPipeline(m.doc, preset);
  const bytes = await (await getIO()).writeBinary(m.doc);
  const after = analyze(await loadModel(bytesSource('out.glb', bytes), ctx.config.limits));
  return { steps, bytes, after };
}

describe('optimize pipeline (no rendering)', () => {
  it('web preset on the skinned Fox keeps bounds through quantization', async () => {
    const before = analyze(await loadModel(await openSource('khronos/Fox.glb', ctx), ctx.config.limits));
    const { after, bytes, steps } = await optimizeBytes('khronos/Fox.glb', 'web');
    expect(bytes.byteLength).toBeLessThan(before.bytes.total);
    expect(after.extensions.used).toEqual(expect.arrayContaining(['EXT_meshopt_compression', 'KHR_mesh_quantization']));
    expect(steps.join(' ')).toMatch(/meshopt/);
    for (let i = 0; i < 3; i++) expect(after.bounds!.size[i]).toBeCloseTo(before.bounds!.size[i], 0);
    expect(after.counts.triangles).toBe(before.counts.triangles);
    expect(after.animations.map((a) => a.name)).toEqual(['Survey', 'Walk', 'Run']);
  });

  it('mobile preset simplifies and caps textures at 1024', async () => {
    const { after } = await optimizeBytes('khronos/Fox.glb', 'mobile');
    expect(after.textures.every((t) => Math.max(t.width, t.height) <= 1024)).toBe(true);
  });

  it('textures are really re-encoded: web → WebP ≤ 2048, mobile → WebP ≤ 1024, ar keeps PNG/JPEG ≤ 2048', async () => {
    // A 4096² PNG on BoxTextured: the case the presets exist for. (Regression: the formats filter
    // once matched "png" against the MIME type "image/png", so no texture was ever processed.)
    const sharp = (await import('sharp')).default;
    // Not a solid color (prune would turn that into a material factor): a pattern.
    const raw = Buffer.alloc(4096 * 4096 * 3);
    for (let i = 0; i < raw.length; i += 3) {
      const p = i / 3;
      raw[i] = (p % 4096) & 0xff;
      raw[i + 1] = Math.floor(p / 4096) & 0xff;
      raw[i + 2] = ((p % 4096) ^ Math.floor(p / 4096)) & 0xff;
    }
    const big = await sharp(raw, { raw: { width: 4096, height: 4096, channels: 3 } }).png().toBuffer();
    const io = await getIO();
    const results: Record<string, { mime: string[]; max: number; bytes: number }> = {};
    for (const preset of ['web', 'mobile', 'ar'] as const) {
      const doc = await io.read(path.join(FIXTURES, 'khronos', 'BoxTextured.glb'));
      doc.getRoot().listTextures()[0].setImage(new Uint8Array(big)).setMimeType('image/png');
      await runPipeline(doc, preset);
      const a = analyze(await loadModel(bytesSource('t.glb', await io.writeBinary(doc)), ctx.config.limits));
      results[preset] = { mime: a.textures.map((t) => t.mime), max: Math.max(...a.textures.map((t) => Math.max(t.width, t.height))), bytes: a.bytes.textures };
    }
    expect(results.web).toMatchObject({ mime: ['image/webp'], max: 2048 });
    expect(results.mobile).toMatchObject({ mime: ['image/webp'], max: 1024 });
    expect(results.ar.mime.every((m) => m === 'image/png' || m === 'image/jpeg')).toBe(true);
    expect(results.ar.max).toBe(2048);
  });

  it('ar preset writes no compression extensions', async () => {
    const { after } = await optimizeBytes('khronos/Fox.glb', 'ar');
    expect(after.extensions.used.filter((e) => /meshopt|draco|webp|avif|quantization/i.test(e))).toEqual([]);
  });

  it('re-optimizing a meshopt file decodes and re-encodes cleanly', async () => {
    const t = tmpWorkspace('reopt-');
    try {
      const first = await optimizeBytes('khronos/Fox.glb', 'web');
      fs.writeFileSync(path.join(t.dir, 'fox.web.glb'), first.bytes);
      const m = await loadModel(await openSource('fox.web.glb', t.ctx), t.ctx.config.limits);
      const steps = await runPipeline(m.doc, 'ar');
      expect(steps[0]).toMatch(/decoded existing meshopt/);
      const out = analyze(await loadModel(bytesSource('x.glb', await (await getIO()).writeBinary(m.doc)), t.ctx.config.limits));
      expect(out.extensions.used).not.toContain('EXT_meshopt_compression');
    } finally {
      t.cleanup();
    }
  });
});

describe('convert_model', () => {
  const t = tmpWorkspace('convert-');
  afterAll(() => t.cleanup());
  for (const f of ['made/crate.obj', 'made/crate.mtl', 'made/crate-checker.png', 'made/block-zup-mm.stl', 'made/colored-cube.ply', 'made/crate-gltf/crate.gltf', 'made/crate-gltf/crate.bin', 'made/crate-gltf/crate-texture.png', 'khronos/Fox.glb']) {
    fs.mkdirSync(path.join(t.dir, path.dirname(f)), { recursive: true });
    fs.copyFileSync(path.join(FIXTURES, f), path.join(t.dir, f));
  }
  const env = { ...t.ctx, engine: new RenderEngine(t.ctx.config) };

  it('OBJ+MTL+texture → GLB keeps the texture', async () => {
    const r = await convertModelTool(env, { model: 'made/crate.obj', to: 'glb' });
    expect(r.text).toMatch(/Wrote made\/crate.glb/);
    const a = analyze(await loadModel(await openSource('made/crate.glb', t.ctx), t.ctx.config.limits));
    expect(a.textures).toHaveLength(1);
    expect(a.counts.triangles).toBe(12);
  });

  it('STL in mm, Z-up → GLB in meters, Y-up', async () => {
    await convertModelTool(env, { model: 'made/block-zup-mm.stl', to: 'glb', source_units: 'mm', source_up: 'z' });
    const a = analyze(await loadModel(await openSource('made/block-zup-mm.glb', t.ctx), t.ctx.config.limits));
    expect(a.bounds!.size.map((v) => +v.toFixed(3))).toEqual([0.02, 0.04, 0.02]);
    expect(a.upAxis.likely).toBe('y');
    expect(a.scale.verdict).toBe('ok');
  });

  it('PLY vertex colors survive', async () => {
    await convertModelTool(env, { model: 'made/colored-cube.ply', to: 'glb' });
    const a = analyze(await loadModel(await openSource('made/colored-cube.glb', t.ctx), t.ctx.config.limits));
    expect(a.meshes[0].primitives[0].attributes).toContain('COLOR_0');
  });

  it('multi-file glTF → GLB is self-contained', async () => {
    await convertModelTool(env, { model: 'made/crate-gltf/crate.gltf', to: 'glb', output: 'packed.glb' });
    const raw = fs.readFileSync(path.join(t.dir, 'packed.glb'));
    expect(raw.subarray(0, 4).toString()).toBe('glTF');
    const a = analyze(await loadModel(await openSource('packed.glb', t.ctx), t.ctx.config.limits));
    expect(a.textures[0].width).toBe(64);
  });

  it('GLB → .gltf + .bin + textures', async () => {
    const r = await convertModelTool(env, { model: 'khronos/Fox.glb', to: 'gltf', output: 'unpacked/fox.gltf' });
    const files = (r.data as { files: string[] }).files;
    expect(files[0]).toBe('unpacked/fox.gltf');
    expect(files.some((f) => f.endsWith('.bin'))).toBe(true);
    expect(files.some((f) => /\.(png|jpg)$/.test(f))).toBe(true);
    const a = analyze(await loadModel(await openSource('unpacked/fox.gltf', t.ctx), t.ctx.config.limits));
    expect(a.counts.triangles).toBe(576);
  });

  it('refuses to overwrite without permission, and rejects glTF unit options', async () => {
    await expect(convertModelTool(env, { model: 'made/crate.obj', to: 'glb' })).rejects.toThrow(/already exists/);
    await expect(convertModelTool(env, { model: 'khronos/Fox.glb', to: 'glb', source_units: 'cm' })).rejects.toThrow(/apply to OBJ/);
  });

  it('FBX gets a clear explanation', async () => {
    fs.writeFileSync(path.join(t.dir, 'thing.fbx'), Buffer.from('Kaydara FBX Binary  \0\x1a\0'));
    await expect(convertModelTool(env, { model: 'thing.fbx', to: 'glb' })).rejects.toThrow(/FBX is not supported.*Blender/s);
  });
});

describe('audit_models', () => {
  it('scans the fixtures folder with stable codes', async () => {
    const { auditModelsTool } = await import('../../src/tools/audit.js');
    const env = { ...ctx, engine: new RenderEngine(ctx.config) };
    const r = await auditModelsTool(env, { folder: 'made', budget: 'mobile-web' });
    const rows = (r.data as { rows: Array<{ file: string; codes: string[]; ok: boolean }> }).rows;
    const by = (f: string) => rows.find((x) => x.file === `made/${f}`)!;
    expect(by('crate.glb').ok).toBe(true);
    expect(by('wrong-scale-cm.glb').codes).toContain('SCALE_HUGE');
    expect(by('z-up.glb').codes).toContain('Z_UP');
    expect(by('non-manifold.glb').codes).toContain('NON_MANIFOLD');
    expect(by('invalid-accessor.glb').codes).toContain('VALIDATION_ERRORS');
    expect(by('missing-texture.gltf').codes).toContain('MISSING_FILE');
    expect(by('html-as-glb.glb').codes).toEqual(['UNREADABLE']);
    expect(by('escape-dotdot.gltf').codes).toContain('UNREADABLE');
    expect(r.text).toMatch(/\| file \| size \|/);
    await expect(auditModelsTool(env, { folder: '../..' })).rejects.toThrow(/outside/);
  });
});

describe('instancing and refractive materials', () => {
  const build = async (withGlass: boolean) => {
    const { Document } = await import('@gltf-transform/core');
    const { KHRMaterialsTransmission } = await import('@gltf-transform/extensions');
    const doc = new Document();
    const buf = doc.createBuffer();
    const tri = () => doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buf);
    const mat = doc.createMaterial('m');
    if (withGlass) mat.setExtension('KHR_materials_transmission', doc.createExtension(KHRMaterialsTransmission).createTransmission().setTransmissionFactor(1));
    const mesh = doc.createMesh('piece').addPrimitive(doc.createPrimitive().setAttribute('POSITION', tri()).setMaterial(mat));
    const scene = doc.createScene();
    for (let i = 0; i < 8; i++) scene.addChild(doc.createNode().setMesh(mesh).setTranslation([i, 0, 0]));
    return doc;
  };
  it('repeated meshes are instanced, unless the model has transmission/volume materials', async () => {
    const plain = await build(false);
    await runPipeline(plain, 'custom', { instance: true, weld: false, prune: false, dedup: false });
    expect(plain.getRoot().listNodes().some((n) => n.getExtension('EXT_mesh_gpu_instancing'))).toBe(true);
    const glass = await build(true);
    const steps = await runPipeline(glass, 'custom', { instance: true, weld: false, prune: false, dedup: false });
    expect(glass.getRoot().listNodes().some((n) => n.getExtension('EXT_mesh_gpu_instancing'))).toBe(false);
    expect(steps.join('\n')).toMatch(/instance skipped: the model has transmission/);
  });
});

describe('decoderNote', () => {
  it('names the exact three.js line for each decoder the output needs', () => {
    const n = decoderNote(['EXT_meshopt_compression', 'EXT_texture_webp', 'KHR_mesh_quantization']);
    expect(n).toMatch(/^The output requires: EXT_meshopt_compression, EXT_texture_webp, KHR_mesh_quantization\./);
    expect(n).toContain("loader.setMeshoptDecoder(MeshoptDecoder) (import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js')");
    expect(n).not.toContain('DRACOLoader');
    expect(n).toContain('meshoptDecoderLocation');
    expect(decoderNote(['KHR_draco_mesh_compression'])).toMatch(/model-viewer fetches the Draco and KTX2 decoders itself/);
    expect(decoderNote(['KHR_draco_mesh_compression'])).toContain('loader.setDRACOLoader(');
    expect(decoderNote(['KHR_texture_basisu'])).toContain('loader.setKTX2Loader(');
  });
  it('says when no decoder is needed', () => {
    expect(decoderNote(['EXT_texture_webp', 'KHR_mesh_quantization'])).toMatch(/no extra setup/);
  });
});
