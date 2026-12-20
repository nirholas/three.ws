import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeConfig } from '../../src/config.js';
import { getIO } from '../../src/io/gltf.js';
import { loadModel } from '../../src/io/model.js';
import { openSource } from '../../src/io/source.js';
import { RenderEngine } from '../../src/render/engine.js';
import { runPipeline } from '../../src/tools/optimize.js';
import { checkScreenshotUrl, screenshotSceneTool } from '../../src/tools/screenshot.js';
import type { ToolEnv } from '../../src/tools/types.js';
import { FIXTURES, tmpWorkspace } from '../helpers.js';
import { startStatic } from '../static-server.js';

const config = makeConfig({ root: FIXTURES });
const engine = new RenderEngine(config);
const env: ToolEnv = { config, workspace: null, engine };
let base = '';
let close: () => Promise<void>;
// Compressed models, made with the toolkit's own pipeline and served at /generated/.
const gen = tmpWorkspace('shot-');
beforeAll(async () => {
  fs.copyFileSync(path.join(FIXTURES, 'made', 'crate.glb'), path.join(gen.dir, 'crate.glb'));
  const m = await loadModel(await openSource('crate.glb', gen.ctx), gen.ctx.config.limits);
  await runPipeline(m.doc, 'custom', { compression: 'meshopt', texture_format: 'keep' });
  fs.writeFileSync(path.join(gen.dir, 'crate-meshopt.glb'), await (await getIO()).writeBinary(m.doc));
  const s = await startStatic([['/generated/', gen.dir]]);
  base = s.url;
  close = s.close;
}, 60_000);
afterAll(async () => {
  await engine.close();
  await close();
  gen.cleanup();
});

type Finding = { id: string; severity: string };
const shot = async (page: string, extra: Partial<Parameters<typeof screenshotSceneTool>[1]> = {}) => {
  const r = await screenshotSceneTool(env, { url: `${base}/${page}.html`, wait_ms: 300, viewport: { width: 800, height: 500 }, ...extra });
  return { r, ids: ((r.data as { findings: Finding[] }).findings ?? []).map((f) => f.id), findings: (r.data as { findings: Finding[] }).findings };
};

describe('screenshot_scene URL policy', () => {
  it('local mode: localhost only unless allowlisted', () => {
    expect(checkScreenshotUrl('http://localhost:5173/', 'local', []).hostname).toBe('localhost');
    expect(checkScreenshotUrl('http://127.0.0.1:3000/x', 'local', []).port).toBe('3000');
    expect(() => checkScreenshotUrl('https://example.com/', 'local', [])).toThrow(/--allow-host example.com/);
    expect(checkScreenshotUrl('https://staging.example.com/', 'local', ['*.example.com']).hostname).toBe('staging.example.com');
    expect(() => checkScreenshotUrl('file:///etc/passwd', 'local', [])).toThrow(/http/);
  });
  it('remote mode: allowlist only, never localhost', () => {
    expect(() => checkScreenshotUrl('http://localhost:5173/', 'remote', [])).toThrow(/only opens/);
    expect(() => checkScreenshotUrl('http://169.254.169.254/', 'remote', ['example.com'])).toThrow(/only opens/);
    expect(checkScreenshotUrl('https://example.com/', 'remote', ['example.com']).hostname).toBe('example.com');
  });
});

describe('screenshot_scene probes (one broken page per check)', () => {
  it('good page: image, renderer.info, no errors', async () => {
    const { r, findings } = await shot('good');
    expect(r.images).toHaveLength(1);
    expect(findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(r.text).toMatch(/three.js r187: \d+ frames rendered; renderer.info: 1 draw calls, 12 triangles/);
  });
  it('a loaded glTF model page is clean', async () => {
    const { findings, r } = await shot('model-ok', { wait_ms: 1500 });
    expect(findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(r.text).toMatch(/576 triangles/);
  });
  it('waits for a slow model to load, then reports the real cause (no_lights), not an empty scene', async () => {
    const { ids, r } = await shot('slow-model', { url: `${base}/slow-model.html?delay=4000` });
    expect(ids).toContain('no_lights');
    expect(ids).not.toContain('empty_scene');
    expect(ids).not.toContain('still_loading');
    expect(r.text).toMatch(/waited \d+\.\d s for assets and loaders to finish/);
    expect((r.data as { load: { settled: boolean } }).load.settled).toBe(true);
  });
  it('says still_loading (and does not call the scene broken) when the model outlasts max_load_ms', async () => {
    const { findings, r } = await shot('slow-model', { url: `${base}/slow-model.html?delay=15000`, max_load_ms: 1500 });
    const byId = Object.fromEntries(findings.map((f) => [f.id, f]));
    expect(byId.still_loading?.severity).toBe('warning');
    expect(r.text).toMatch(/still loading after \d+\.\d s.*Fox\.glb \(request open/);
    expect(byId.empty_scene?.severity ?? 'info').toBe('info');
    expect(findings.filter((f) => f.severity === 'error')).toEqual([]);
  });
  it('does not wait for a long-poll request, and does not call the page still loading', async () => {
    // Judged on the settle time, not wall-clock: browser startup on a busy machine says nothing
    // about the fix. Without it the capture would wait the full max_load_ms (20 s) and report still_loading.
    const { ids, r } = await shot('long-poll');
    expect(ids).not.toContain('still_loading');
    expect(ids).not.toContain('empty_scene');
    expect(r.text).toMatch(/waited \d+\.\d s for assets and loaders to finish \(1 long-lived non-asset request\(s\) still open, not waited for\)/);
    expect((r.data as { load: { settled: boolean; ms: number } }).load.settled).toBe(true);
    expect((r.data as { load: { ms: number } }).load.ms).toBeLessThan(15_000);
  });
  const cases: Array<[string, string]> = [
    ['zero-size', 'zero_size_canvas'],
    ['default-canvas-size', 'default_canvas_size'],
    ['no-render', 'no_render_calls'],
    ['camera-inside', 'camera_inside_object'],
    ['beyond-far', 'beyond_far_plane'],
    ['nearer-than-near', 'nearer_than_near_plane'],
    ['outside-view', 'outside_view'],
    ['too-small', 'too_small'],
    ['no-lights', 'no_lights'],
    ['metal-no-env', 'metal_without_env'],
    ['texture-404', 'texture_not_loaded'],
    ['color-space', 'color_texture_not_srgb'],
    ['color-space', 'linear_output'],
    ['depth-precision', 'depth_precision'],
    ['spa-fallback', 'html_instead_of_asset'],
    ['page-error', 'page_errors'],
    ['empty-scene', 'empty_scene'],
  ];
  for (const [page, id] of cases) {
    it(`${page} → ${id}`, async () => {
      const { ids, r } = await shot(page);
      expect(ids, r.text).toContain(id);
    });
  }
  it('renders into render targets (PMREM) are not taken for the scene camera or for frames', async () => {
    // Found in a live Grok run: a page that built its environment with PMREMGenerator and then threw
    // before its render loop was reported as "camera PerspectiveCamera fov -90 ... at (0, 0, 0)" with
    // frames rendered, which is PMREM's internal cube camera, not the page's.
    const { ids, r } = await shot('pmrem-then-error');
    expect(ids).toContain('page_errors');
    expect(ids).toContain('no_render_calls');
    expect(r.text).toMatch(/only into render targets/);
    expect(r.text).not.toMatch(/fov -90/);
    const three = (r.data as { three: { frames: number; camera: unknown } }).three;
    expect(three.frames).toBe(0);
    expect(three.camera).toBeNull();
  });
  it('a compressed model loaded without its decoder → missing_decoder, ranked first, with the exact fix', async () => {
    // Found in a live Grok run: after optimize_model the page showed nothing, and the probe said only
    // empty_scene; the cause (no setMeshoptDecoder) was in the console log.
    const { ids, r } = await shot('missing-decoder', { wait_ms: 1500 });
    expect(ids[0]).toBe('missing_decoder');
    expect(r.text).toMatch(/EXT_meshopt_compression/);
    expect(r.text).toMatch(/loader\.setMeshoptDecoder\(MeshoptDecoder\)/);
  });
  it('says when nothing the page loads changed since the last call and it is still broken', async () => {
    // Found live: an agent printed the fixed code in its reply, never wrote the file, re-checked and
    // reported success. The second check now says the page is unchanged.
    const page = path.join(gen.dir, 'changing.html');
    const broken = fs.readFileSync(path.join(FIXTURES, '..', 'pages', 'no-lights.html'), 'utf8');
    fs.writeFileSync(page, broken);
    const once = await shot('generated/changing');
    expect(once.ids).toContain('no_lights');
    expect(once.r.text).not.toMatch(/^Unchanged:/m);
    const again = await shot('generated/changing');
    expect(again.r.text).toMatch(/^Unchanged: nothing this page loads \(\d+ same-origin files/m);
    expect((again.r.data as { unchangedSinceLastCall?: unknown }).unchangedSinceLastCall).toBeTruthy();
    // The edit lands, made of the exact code the finding's fix gives: no note, and the probe is clean.
    const fix = (again.findings.find((f) => f.id === 'no_lights') as unknown as { fix: string }).fix;
    const importLine = /import \{ RoomEnvironment \} from '[^']+';/.exec(fix)![0];
    const envLine = /scene\.environment = new THREE\.PMREMGenerator\(renderer\)\.fromScene\(new RoomEnvironment\(\), 0\.04\)\.texture;/.exec(fix)![0];
    fs.writeFileSync(page, broken.replace('import * as THREE from "three";', `import * as THREE from "three";\n${importLine}`).replace('scene.add(box);', `scene.add(box);\n${envLine}`));
    const fixed = await shot('generated/changing');
    expect(fixed.r.text).not.toMatch(/^Unchanged:/m);
    expect(fixed.findings.filter((f) => f.severity !== 'info'), fixed.r.text).toEqual([]);
  });
  it('no_lights on metallic materials says lights alone are not enough', async () => {
    // Live Grok runs added only lights to a metallic model and stopped with it still dark.
    const broken = fs.readFileSync(path.join(FIXTURES, '..', 'pages', 'no-lights.html'), 'utf8');
    fs.writeFileSync(path.join(gen.dir, 'metal-no-lights.html'), broken.replace('new THREE.MeshStandardMaterial({ color: 0xff6633 })', 'new THREE.MeshStandardMaterial({ color: 0xff6633, metalness: 1 })'));
    const { r, ids } = await shot('generated/metal-no-lights');
    expect(ids).toContain('no_lights');
    expect(r.text).toMatch(/1 of them are metallic, so lights alone would still leave them dark: use the environment map/);
  });
  it('a clean page checked twice gets no unchanged note', async () => {
    await shot('good');
    const { r } = await shot('good');
    expect(r.text).not.toMatch(/^Unchanged:/m);
  });
  it('texture-404 also reports the HTTP error', async () => {
    const { ids, r } = await shot('texture-404');
    expect(ids).toContain('asset_http_error');
    expect(r.text).toMatch(/404 .*does-not-exist.png/);
  });
  it('probe: false skips the checks but still captures', async () => {
    const { ids, r } = await shot('no-lights', { probe: false });
    expect(ids).toEqual([]);
    expect(r.images).toHaveLength(1);
  });
  it('the page cannot navigate the browser to a host that is not allowed', async () => {
    const { r } = await shot('redirect-away', { probe: false });
    expect(r.text).toMatch(/Blocked navigations[\s\S]*https:\/\/example.com\//);
  });
  it('a stopped dev server gives a clear error', async () => {
    await expect(screenshotSceneTool(env, { url: 'http://127.0.0.1:9/' })).rejects.toThrow(/dev server running/);
  });
});
