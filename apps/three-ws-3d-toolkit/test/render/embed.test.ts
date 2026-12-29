import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as esbuild from 'esbuild';
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getIO } from '../../src/io/gltf.js';
import { loadModel } from '../../src/io/model.js';
import { openSource } from '../../src/io/source.js';
import { PACKAGE_ROOT, RenderEngine, THREE_ROOT, VIRTUAL_ORIGIN, dataUrlToBuffer, mimeFor } from '../../src/render/engine.js';
import { hexToRgb, toRaw } from '../../src/render/image.js';
import { CDN, generateEmbedTool } from '../../src/tools/embed.js';
import { runPipeline } from '../../src/tools/optimize.js';
import type { ToolEnv } from '../../src/tools/types.js';
import { FIXTURES, REPO, tmpWorkspace } from '../helpers.js';

const require = createRequire(import.meta.url);
const MODEL_VIEWER_FILE = path.join(path.dirname(require.resolve('@google/model-viewer/package.json')), 'dist', 'model-viewer.min.js');
const PROBE = fs.readFileSync(path.join(PACKAGE_ROOT, 'renderer', 'probe.js'), 'utf8');

const t = tmpWorkspace('embed-');
const engine = new RenderEngine(t.ctx.config);
const env: ToolEnv = { ...t.ctx, engine };
const models: Record<string, Uint8Array> = {};

beforeAll(async () => {
  for (const f of ['made/crate.glb', 'khronos/Fox.glb']) {
    fs.copyFileSync(path.join(FIXTURES, f), path.join(t.dir, path.basename(f)));
  }
  // Compressed variants, made with the toolkit's own pipeline.
  for (const [name, compression] of [
    ['fox-meshopt.glb', 'meshopt'],
    ['crate-draco.glb', 'draco'],
  ] as const) {
    const src = name.startsWith('fox') ? 'Fox.glb' : 'crate.glb';
    const m = await loadModel(await openSource(src, t.ctx), t.ctx.config.limits);
    await runPipeline(m.doc, 'custom', { compression, texture_format: 'keep' });
    fs.writeFileSync(path.join(t.dir, name), await (await getIO()).writeBinary(m.doc));
  }
  for (const f of fs.readdirSync(t.dir)) if (f.endsWith('.glb')) models[f] = fs.readFileSync(path.join(t.dir, f));
}, 120_000);
afterAll(async () => {
  await engine.close();
  t.cleanup();
});

/** Map CDN URLs used by generated code to the local copies, so tests run offline. */
function cdnFile(u: URL): string | null {
  const s = u.toString();
  if (s.startsWith(CDN.three)) return path.join(THREE_ROOT, s.slice(CDN.three.length).split('?')[0]);
  if (s === CDN.modelViewer) return MODEL_VIEWER_FILE;
  if (s === CDN.meshoptClassic) return path.join(path.dirname(require.resolve('meshoptimizer')), 'meshopt_decoder.cjs');
  // drei's default Draco decoder location.
  const draco = s.match(/^https:\/\/www\.gstatic\.com\/draco\/versioned\/decoders\/[\d.]+\/(.+)$/);
  if (draco) return path.join(THREE_ROOT, 'examples/jsm/libs/draco/gltf', draco[1]);
  return null;
}

async function serveAndCapture(files: Record<string, { body: string | Uint8Array; type: string }>, capture: (page: Page) => Promise<string>): Promise<{ png: Buffer; errors: string[] }> {
  const errors: string[] = [];
  return engine.withPage(
    {
      timeoutMs: 240_000,
      viewport: { width: 640, height: 480 },
      handler: async (route, u) => {
        const local = cdnFile(u);
        if (local && fs.existsSync(local)) return route.fulfill({ status: 200, body: fs.readFileSync(local), contentType: mimeFor(local) });
        if (u.origin === VIRTUAL_ORIGIN) {
          const f = files[u.pathname];
          if (f) return route.fulfill({ status: 200, body: Buffer.from(f.body), contentType: f.type });
          const m = u.pathname.match(/^\/models\/(.+)$/);
          if (m && models[m[1]]) return route.fulfill({ status: 200, body: Buffer.from(models[m[1]]), contentType: 'model/gltf-binary' });
        }
        errors.push(`unrouted request ${u}`);
        return route.abort('blockedbyclient');
      },
    },
    async (page) => {
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript({ content: PROBE });
      await page.goto(`${VIRTUAL_ORIGIN}/index.html`);
      const url = await capture(page);
      return { png: dataUrlToBuffer(url), errors };
    },
  );
}

/** Wait for a three.js page to draw frames with the model in it, then read the canvas. */
async function captureThree(page: Page): Promise<string> {
  await page.waitForFunction(() => {
    const p = (window as unknown as { __threeWs3dToolkitProbe: { state: { renderers: Array<{ frames: number; lastScene: { children: Array<{ isMesh?: boolean; children: unknown[] }> } | null }> } } }).__threeWs3dToolkitProbe;
    const r = p.state.renderers[0];
    if (!r || r.frames < 5 || !r.lastScene) return false;
    let meshes = 0;
    (r.lastScene as unknown as { traverse: (f: (o: { isMesh?: boolean }) => void) => void }).traverse((o) => {
      if (o.isMesh) meshes++;
    });
    return meshes > 0;
  }, null, { timeout: 120_000, polling: 250 });
  await page.waitForTimeout(800);
  return page.evaluate(() => {
    const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return c.toDataURL('image/png');
  });
}

async function captureModelViewer(page: Page): Promise<string> {
  await page.waitForFunction(() => {
    const el = document.querySelector('model-viewer') as unknown as { loaded?: boolean; modelIsVisible?: boolean } | null;
    return !!el && el.loaded === true && el.modelIsVisible === true;
  }, null, { timeout: 120_000, polling: 250 });
  await page.waitForTimeout(1500);
  // Capture the opening view the snippet configures, the same on a fast or a busy host: first animation
  // frame (Fox's clip moves the body around), camera at its goal (model-viewer eases toward it, slowly
  // on SwiftShader), no interaction-prompt wiggle. Then let two frames render.
  await page.evaluate(async () => {
    const el = document.querySelector('model-viewer') as unknown as { interactionPrompt: string; pause: () => void; currentTime: number; jumpCameraToGoal: () => void };
    el.interactionPrompt = 'none';
    el.pause();
    el.currentTime = 0;
    el.jumpCameraToGoal();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  return page.evaluate(async () => {
    const el = document.querySelector('model-viewer') as unknown as { toDataURL: (t: string) => string };
    return el.toDataURL('image/png');
  });
}

/** The model is visible: a good share of pixels differ from the corner (background) color, with real variety. */
async function expectModelVisible(png: Buffer, label: string) {
  const raw = await toRaw(png);
  const bg: [number, number, number] = [raw.data[0], raw.data[1], raw.data[2]];
  let fg = 0;
  const colors = new Set<number>();
  for (let i = 0; i < raw.width * raw.height; i++) {
    const j = i * 3;
    if (Math.abs(raw.data[j] - bg[0]) + Math.abs(raw.data[j + 1] - bg[1]) + Math.abs(raw.data[j + 2] - bg[2]) > 30) fg++;
    colors.add(((raw.data[j] >> 3) << 10) | ((raw.data[j + 1] >> 3) << 5) | (raw.data[j + 2] >> 3));
  }
  const frac = fg / (raw.width * raw.height);
  expect(frac, `${label}: model covers ${(frac * 100).toFixed(1)}% of the canvas`).toBeGreaterThan(0.03);
  expect(colors.size, `${label}: distinct colors`).toBeGreaterThan(8);
  fs.mkdirSync(path.join(REPO, 'test', '.tmp', 'embed-shots'), { recursive: true });
  fs.writeFileSync(path.join(REPO, 'test', '.tmp', 'embed-shots', `${label}.png`), png);
  void hexToRgb;
}

const code = async (model: string, target: 'three' | 'r3f' | 'model-viewer', extra = {}) =>
  ((await generateEmbedTool(env, { model, target, model_url: `/models/${model}`, ...extra })).data as { code: string }).code;

describe('generate_embed snippets render', () => {
  for (const model of ['crate.glb', 'Fox.glb', 'fox-meshopt.glb', 'crate-draco.glb']) {
    it(`three (html) · ${model}`, async () => {
      const html = await code(model, 'three');
      if (model.includes('meshopt')) expect(html).toContain('setMeshoptDecoder');
      if (model.includes('draco')) expect(html).toContain('setDRACOLoader');
      if (model === 'Fox.glb') expect(html).toContain('AnimationMixer');
      const { png, errors } = await serveAndCapture({ '/index.html': { body: html, type: 'text/html' } }, captureThree);
      expect(errors).toEqual([]);
      await expectModelVisible(png, `three-html-${model}`);
    });
  }

  it('three (module) · Fox.glb', async () => {
    const mod = await code('Fox.glb', 'three', { style: 'module' });
    expect(mod).toContain('export function mountModel');
    const html = `<!doctype html><html><head><style>html,body{margin:0;height:100%}canvas{width:100%;height:100%;display:block}</style>
<script type="importmap">{"imports":{"three":"${CDN.three}build/three.module.js","three/addons/":"${CDN.three}examples/jsm/"}}</script></head>
<body><canvas></canvas><script type="module">import { mountModel } from '/mount.js'; mountModel(document.querySelector('canvas'));</script></body></html>`;
    const { png, errors } = await serveAndCapture({ '/index.html': { body: html, type: 'text/html' }, '/mount.js': { body: mod, type: 'text/javascript' } }, captureThree);
    expect(errors).toEqual([]);
    await expectModelVisible(png, 'three-module-fox');
  });

  for (const model of ['crate.glb', 'Fox.glb', 'fox-meshopt.glb', 'crate-draco.glb']) {
    it(`r3f · ${model}`, async () => {
      const jsx = await code(model, 'r3f');
      const dir = fs.mkdtempSync(path.join(t.dir, 'r3f-'));
      fs.writeFileSync(path.join(dir, 'ModelViewer.jsx'), jsx);
      fs.writeFileSync(path.join(dir, 'main.jsx'), "import { createRoot } from 'react-dom/client';\nimport ModelViewer from './ModelViewer.jsx';\ncreateRoot(document.getElementById('root')).render(<ModelViewer />);\n");
      const out = await esbuild.build({
        entryPoints: [path.join(dir, 'main.jsx')],
        bundle: true,
        format: 'esm',
        write: false,
        jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"production"' },
        logLevel: 'silent',
        absWorkingDir: REPO,
        nodePaths: [path.join(REPO, 'node_modules')],
      });
      const html = '<!doctype html><html><head><style>html,body,#root{margin:0;height:100%}</style></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>';
      const { png, errors } = await serveAndCapture({ '/index.html': { body: html, type: 'text/html' }, '/app.js': { body: out.outputFiles[0].text, type: 'text/javascript' } }, captureThree);
      expect(errors).toEqual([]);
      await expectModelVisible(png, `r3f-${model}`);
    });
  }

  for (const model of ['crate.glb', 'crate-draco.glb', 'Fox.glb', 'fox-meshopt.glb']) {
    it(`model-viewer · ${model}`, async () => {
      const snippet = await code(model, 'model-viewer');
      expect(snippet).toContain(CDN.modelViewer);
      if (model.includes('meshopt')) expect(snippet).toContain('meshoptDecoderLocation');
      const html = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">${snippet}</body></html>`;
      const { png, errors } = await serveAndCapture({ '/index.html': { body: html, type: 'text/html' } }, captureModelViewer);
      expect(errors.filter((e) => !/WebXR|xr-spatial-tracking/i.test(e))).toEqual([]);
      await expectModelVisible(png, `model-viewer-${model}`);
    });
  }
});
