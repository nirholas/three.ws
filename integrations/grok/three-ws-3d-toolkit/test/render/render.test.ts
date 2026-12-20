import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import { RenderEngine } from '../../src/render/engine.js';
import { hexToRgb, ssim, toRaw } from '../../src/render/image.js';
import { compareModelsTool } from '../../src/tools/compare.js';
import { optimizeModelTool } from '../../src/tools/optimize.js';
import { renderModelTool } from '../../src/tools/render.js';
import type { ToolEnv } from '../../src/tools/types.js';
import { FIXTURES, REPO, tmpWorkspace } from '../helpers.js';

const t = tmpWorkspace('render-');
for (const f of ['khronos/Fox.glb', 'khronos/Box.glb', 'khronos/AnimatedMorphCube.glb', 'made/crate.glb', 'made/missing-texture.gltf', 'made/invalid-accessor.glb', 'made/crate.obj', 'made/crate.mtl', 'made/crate-checker.png', 'made/points.ply', 'made/z-up.glb', 'khronos/MosquitoInAmber-256.glb']) {
  fs.mkdirSync(path.join(t.dir, path.dirname(f)), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, f), path.join(t.dir, f));
}
const engine = new RenderEngine(t.ctx.config);
const env: ToolEnv = { ...t.ctx, engine };
afterAll(async () => {
  await engine.close();
  t.cleanup();
});

const GOLDEN = path.join(REPO, 'test', 'golden');
// View labels are drawn with the host's sans-serif font, which differs between machines (and
// changed on this host after a reboot). Single-view goldens therefore skip the label strip at the
// top; the picture of the model itself is what is compared.
const LABEL_STRIP = 32;
const dropTop = async (b: Buffer) => {
  const m = await sharp(b).metadata();
  return sharp(b).extract({ left: 0, top: LABEL_STRIP, width: m.width!, height: m.height! - LABEL_STRIP }).png().toBuffer();
};
async function golden(name: string, png: Buffer, min = 0.98, opts: { skipLabel?: boolean } = {}) {
  const file = path.join(GOLDEN, `${name}.png`);
  if (process.env.UPDATE_GOLDEN === '1' || !fs.existsSync(file)) {
    fs.writeFileSync(file, png);
    return 1;
  }
  const load = (x: Buffer) => (opts.skipLabel ? dropTop(x).then(toRaw) : toRaw(x));
  const [a, b] = await Promise.all([load(fs.readFileSync(file)), load(png)]);
  expect([b.width, b.height]).toEqual([a.width, a.height]);
  const s = ssim(a, b);
  expect(s, `${name} differs from its golden image (SSIM ${s})`).toBeGreaterThanOrEqual(min);
  return s;
}

describe('render_model', () => {
  it('Fox contact sheet: 6 labelled views, matches golden', async () => {
    const r = await renderModelTool(env, { model: 'khronos/Fox.glb', size: 256 });
    expect(r.images).toHaveLength(1);
    const meta = await sharp(r.images![0].data).metadata();
    expect([meta.width, meta.height]).toEqual([768, 512]);
    expect(r.text).toMatch(/6 views/);
    expect(r.text).toMatch(/"Walk"/);
    await golden('fox-sheet', r.images![0].data);
  });

  it('modes give different pictures (wireframe, normals, uv)', async () => {
    const shots: Record<string, Buffer> = {};
    for (const mode of ['shaded', 'wireframe', 'normals', 'uv'] as const) {
      const r = await renderModelTool(env, { model: 'made/crate.glb', size: 192, views: ['three-quarter'], mode });
      shots[mode] = r.images![0].data;
      await golden(`crate-${mode}`, shots[mode], 0.98, { skipLabel: true });
    }
    const raw = await Promise.all(Object.values(shots).map((b) => toRaw(b)));
    for (let i = 1; i < raw.length; i++) expect(ssim(raw[0], raw[i])).toBeLessThan(0.95);
  });

  it('turntable WebP and GIF with the requested frame count', async () => {
    const r = await renderModelTool(env, { model: 'made/crate.glb', size: 128, views: ['front'], turntable: { frames: 6, size: 96, format: 'gif' } });
    const gif = r.images!.find((i) => i.mimeType === 'image/gif')!;
    expect((await sharp(gif.data, { animated: true }).metadata()).pages).toBe(6);
    const w = await renderModelTool(env, { model: 'made/crate.glb', size: 128, views: ['front'], turntable: { frames: 4, size: 96 } });
    const webp = w.images!.find((i) => i.mimeType === 'image/webp')!;
    expect((await sharp(webp.data, { animated: true }).metadata()).pages).toBe(4);
  });

  it('poses an animation at a time', async () => {
    const a = await renderModelTool(env, { model: 'khronos/Fox.glb', size: 160, views: ['right'], animation: { name: 'Run', time: 0.3 } });
    const b = await renderModelTool(env, { model: 'khronos/Fox.glb', size: 160, views: ['right'] });
    expect(a.text).toMatch(/animation "Run" at 0.3s/);
    expect(ssim(await toRaw(a.images![0].data), await toRaw(b.images![0].data), { background: hexToRgb('#dfe2e6') })).toBeLessThan(0.97);
    await expect(renderModelTool(env, { model: 'khronos/Fox.glb', size: 160, views: ['right'], animation: { name: 'Dance' } })).rejects.toThrow(/not found.*Survey/);
  });

  it('renders OBJ (through conversion) and a PLY point cloud', async () => {
    const o = await renderModelTool(env, { model: 'made/crate.obj', size: 160, views: ['three-quarter'] });
    await golden('crate-obj', o.images![0].data, 0.98, { skipLabel: true });
    const p = await renderModelTool(env, { model: 'made/points.ply', size: 160, views: ['front'] });
    expect(p.images).toHaveLength(1);
  });

  it('resources referenced with ../ load in the renderer (same picture as side-by-side files)', async () => {
    const g = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'made', 'crate-gltf', 'crate.gltf'), 'utf8'));
    fs.mkdirSync(path.join(t.dir, 'up', 'models'), { recursive: true });
    fs.mkdirSync(path.join(t.dir, 'up', 'assets'), { recursive: true });
    for (const f of ['crate.bin', 'crate-texture.png']) fs.copyFileSync(path.join(FIXTURES, 'made', 'crate-gltf', f), path.join(t.dir, 'up', 'assets', f));
    g.buffers[0].uri = '../assets/crate.bin';
    g.images[0].uri = '../assets/crate-texture.png';
    fs.writeFileSync(path.join(t.dir, 'up', 'models', 'crate.gltf'), JSON.stringify(g));
    fs.mkdirSync(path.join(t.dir, 'flat'), { recursive: true });
    for (const f of ['crate.gltf', 'crate.bin', 'crate-texture.png']) fs.copyFileSync(path.join(FIXTURES, 'made', 'crate-gltf', f), path.join(t.dir, 'flat', f));
    const up = await renderModelTool(env, { model: 'up/models/crate.gltf', size: 160, views: ['three-quarter'] });
    const flat = await renderModelTool(env, { model: 'flat/crate.gltf', size: 160, views: ['three-quarter'] });
    expect(up.text).not.toMatch(/Loader messages/);
    expect(ssim(await toRaw(up.images![0].data), await toRaw(flat.images![0].data))).toBeGreaterThan(0.99);
  });

  it('missing texture still renders; invalid accessor fails cleanly', async () => {
    const r = await renderModelTool(env, { model: 'made/missing-texture.gltf', size: 128, views: ['front'] });
    expect(r.text).toMatch(/Missing image/);
    await expect(renderModelTool(env, { model: 'made/invalid-accessor.glb', size: 128 })).rejects.toThrow(/out of bounds|runs past/);
  });

  it('save_to writes the sheet inside the workspace only', async () => {
    const r = await renderModelTool(env, { model: 'khronos/Box.glb', size: 96, views: ['front'], save_to: 'shots/box.png' });
    expect(fs.existsSync(path.join(t.dir, 'shots/box.png'))).toBe(true);
    expect(r.text).toMatch(/Saved: shots\/box.png/);
    await expect(renderModelTool(env, { model: 'khronos/Box.glb', size: 96, views: ['front'], save_to: '../escape.png' })).rejects.toThrow(/outside/);
  });

  it('rejects bad sizes and colors', async () => {
    await expect(renderModelTool(env, { model: 'khronos/Box.glb', size: 99999 })).rejects.toThrow(/size/);
    await expect(renderModelTool(env, { model: 'khronos/Box.glb', background: 'red; drop' })).rejects.toThrow(/background/);
  });
});

describe('compare_models', () => {
  it('identical models score 1; different models score lower; stats table present', async () => {
    const same = await compareModelsTool(env, { a: 'made/crate.glb', b: 'made/crate.glb', size: 128, views: ['front', 'three-quarter'] });
    const scores = (same.data as { ssim: Array<{ ssim: number }> }).ssim;
    expect(scores.every((s) => s.ssim > 0.9999)).toBe(true);
    const diff = await compareModelsTool(env, { a: 'made/crate.glb', b: 'made/z-up.glb', size: 128, views: ['front'] });
    expect((diff.data as { ssim: Array<{ ssim: number }> }).ssim[0].ssim).toBeLessThan(0.9);
    expect(diff.text).toMatch(/\| triangles \(rendered, with instances\) \|/);
  });
});

describe('transmission (KHR_materials_transmission)', () => {
  // A newcomer test found the mosquito in Khronos' MosquitoInAmber invisible in every render:
  // since three r183, RoomEnvironment's ceiling light reflected over the whole front of the amber,
  // so render_model showed solid amber and optimize_model's before/after diff could not see the
  // inside at all. Removing the mosquito must visibly change the front view.
  it('what is inside a transmissive material shows in the render', async () => {
    const { NodeIO } = await import('@gltf-transform/core');
    const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    const doc = await io.read(path.join(t.dir, 'khronos/MosquitoInAmber-256.glb'));
    const bug = doc.getRoot().listMeshes().filter((m) => /mosquito/i.test(m.getName()));
    expect(bug).toHaveLength(1);
    bug[0].dispose();
    await io.write(path.join(t.dir, 'khronos/AmberOnly.glb'), doc);
    const shot = async (model: string) => (await renderModelTool(env, { model, size: 256, views: ['front'] })).images![0].data;
    const [withBug, without] = await Promise.all([shot('khronos/MosquitoInAmber-256.glb'), shot('khronos/AmberOnly.glb')]);
    const [a, b] = await Promise.all([dropTop(withBug).then(toRaw), dropTop(without).then(toRaw)]);
    const s = ssim(a, b, { background: hexToRgb('#dfe2e6') });
    expect(s, `the mosquito inside the amber should change the front view (SSIM ${s})`).toBeLessThan(0.95);
  }, 240_000);
});

describe('optimize_model', () => {
  it('web preset: smaller file, SSIM proof passes, output written, input untouched', async () => {
    const before = fs.readFileSync(path.join(t.dir, 'khronos/Fox.glb'));
    const r = await optimizeModelTool(env, { model: 'khronos/Fox.glb', size: 192 });
    const d = r.data as { regressed: boolean; output: string; bytesAfter: number; bytesBefore: number; ssim: Array<{ ssim: number }> };
    expect(d.regressed).toBe(false);
    expect(d.bytesAfter).toBeLessThan(d.bytesBefore);
    expect(d.ssim).toHaveLength(6);
    expect(d.output).toBe('khronos/Fox.web.glb');
    expect(fs.readFileSync(path.join(t.dir, 'khronos/Fox.glb')).equals(before)).toBe(true);
    expect(r.images).toHaveLength(1);
  });

  it('refuses when the proof fails, and deletes nothing / writes nothing', async () => {
    const r = await optimizeModelTool(env, { model: 'khronos/Fox.glb', preset: 'custom', custom: { simplify_ratio: 0.05, simplify_error: 0.5 }, output: 'refused.glb', size: 192, min_ssim: 0.999 });
    const d = r.data as { regressed: boolean; kept: boolean };
    expect(d.regressed).toBe(true);
    expect(d.kept).toBe(false);
    expect(r.text).toMatch(/^REFUSED/);
    expect(fs.existsSync(path.join(t.dir, 'refused.glb'))).toBe(false);
  });

  it('on_regression warn keeps the file and says so', async () => {
    const r = await optimizeModelTool(env, { model: 'khronos/Fox.glb', preset: 'custom', custom: { simplify_ratio: 0.05, simplify_error: 0.5 }, output: 'kept.glb', size: 160, min_ssim: 0.999, on_regression: 'warn' });
    expect(r.text).toMatch(/^WARNING/);
    expect(fs.existsSync(path.join(t.dir, 'kept.glb'))).toBe(true);
  });

  it('never overwrites the input unless asked', async () => {
    await expect(optimizeModelTool(env, { model: 'made/crate.glb', output: 'made/crate.glb', size: 96 })).rejects.toThrow(/replace the input/);
  });
});
