import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeConfig } from '../../src/config.js';
import { RenderEngine } from '../../src/render/engine.js';
import { checkScreenshotUrl, screenshotSceneTool } from '../../src/tools/screenshot.js';
import type { ToolEnv } from '../../src/tools/types.js';
import { FIXTURES } from '../helpers.js';
import { startStatic } from '../static-server.js';

const config = makeConfig({ root: FIXTURES });
const engine = new RenderEngine(config);
const env: ToolEnv = { config, workspace: null, engine };
let base = '';
let close: () => Promise<void>;
beforeAll(async () => {
  const s = await startStatic();
  base = s.url;
  close = s.close;
});
afterAll(async () => {
  await engine.close();
  await close();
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
