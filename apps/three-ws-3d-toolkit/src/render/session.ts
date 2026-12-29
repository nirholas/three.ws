import path from 'node:path';
import type { BrowserContext, Page, Route } from 'playwright-core';
import sharp from 'sharp';
import { ToolError } from '../config.js';
import type { ModelSource } from '../io/source.js';
import { dataUrlToBuffer, serveStatic, VIRTUAL_ORIGIN, type RenderEngine } from './engine.js';

export interface ViewSpec {
  name: string;
  azimuth: number;
  elevation: number;
}

/** Six views: four sides, top, and a three-quarter hero view. Azimuth 0 looks at the model's front (+Z). */
export const DEFAULT_VIEWS: ViewSpec[] = [
  { name: 'front', azimuth: 0, elevation: 0 },
  { name: 'right', azimuth: 90, elevation: 0 },
  { name: 'back', azimuth: 180, elevation: 0 },
  { name: 'left', azimuth: 270, elevation: 0 },
  { name: 'top', azimuth: 0, elevation: 90 },
  { name: 'three-quarter', azimuth: 35, elevation: 25 },
];

export const NAMED_VIEWS: Record<string, ViewSpec> = Object.fromEntries(
  [...DEFAULT_VIEWS, { name: 'bottom', azimuth: 0, elevation: -90 }, { name: 'three-quarter-back', azimuth: 215, elevation: 25 }].map((v) => [v.name, v]),
);

export type RenderMode = 'shaded' | 'wireframe' | 'normals' | 'uv';

export interface Frame {
  min: number[];
  max: number[];
  center: number[];
  radius: number;
}

/** A model the browser can load: either the original source (with its sandboxed resolver) or in-memory GLB bytes. */
export type BrowserModel = { kind: 'source'; source: ModelSource } | { kind: 'bytes'; name: string; bytes: Uint8Array };

export interface ViewsResult {
  sheet: Buffer | null;
  views: Buffer[];
  frame: Frame;
  animation: { name: string; duration: number; time: number } | null;
  ms: number;
  info: { calls: number; triangles: number };
  errors: string[];
}

export interface LoadResult {
  bounds: Frame | null;
  animations: Array<{ name: string; duration: number }>;
  errors: string[];
}

// Deep base path so legitimate "../" URIs inside a glTF still resolve under /model/<id>/. The
// relative path (which may start with "../") is then sandboxed by the model's own resolver.
const DEPTH = '_/_/_/_/_/_/_/_';

export class RenderSession {
  private models = new Map<string, BrowserModel>();
  private seq = 0;
  constructor(readonly page: Page) {}

  /** Route handler: answers /model/<id>/... from the registered model, and https from the source resolver. */
  async handle(route: Route, u: URL): Promise<void> {
    if (u.origin === VIRTUAL_ORIGIN && u.pathname.startsWith('/model/')) {
      const [, , id] = u.pathname.split('/');
      const m = this.models.get(id);
      const base = `/model/${id}/${DEPTH}`;
      if (!m || !u.pathname.startsWith(`/model/${id}/`)) return route.fulfill({ status: 404, body: 'not found' });
      const rel = path.posix.relative(base, u.pathname);
      if (m.kind === 'bytes') {
        if (rel === encodeURIComponent(m.name)) return route.fulfill({ status: 200, body: Buffer.from(m.bytes), contentType: 'model/gltf-binary' });
        return route.fulfill({ status: 404, body: 'not found' });
      }
      const src = m.source;
      if (rel === encodeURIComponent(src.name)) return route.fulfill({ status: 200, body: Buffer.from(src.bytes), contentType: 'application/octet-stream' });
      try {
        const bytes = await src.resolveUri(rel + (u.search || ''));
        return route.fulfill({ status: 200, body: Buffer.from(bytes), contentType: 'application/octet-stream' });
      } catch (e) {
        return route.fulfill({ status: 404, contentType: 'text/plain', body: (e as Error).message });
      }
    }
    if (u.protocol === 'https:') {
      // Absolute https URIs inside a model: fetch through the first source's SSRF-guarded resolver.
      const src = [...this.models.values()].find((m): m is { kind: 'source'; source: ModelSource } => m.kind === 'source');
      if (src) {
        try {
          const bytes = await src.source.resolveUri(u.toString());
          return route.fulfill({ status: 200, body: Buffer.from(bytes), contentType: 'application/octet-stream' });
        } catch (e) {
          return route.fulfill({ status: 404, contentType: 'text/plain', body: (e as Error).message });
        }
      }
    }
    return route.abort('blockedbyclient');
  }

  /** Forget every model and free its GPU memory, so the page can serve the next job. */
  async reset(): Promise<void> {
    const ids = [...this.models.keys()];
    this.models.clear();
    await this.page.evaluate((list) => {
      const tk = (window as unknown as { __toolkit: { dispose: (id: string) => void; errors: string[] } }).__toolkit;
      for (const id of list) tk.dispose(id);
      tk.errors.length = 0;
    }, ids);
  }

  async load(model: BrowserModel): Promise<{ id: string; result: LoadResult }> {
    const id = `m${this.seq++}`;
    this.models.set(id, model);
    const name = model.kind === 'bytes' ? model.name : model.source.name;
    const url = `/model/${id}/${DEPTH}/${encodeURIComponent(name)}`;
    try {
      const result = await this.page.evaluate((o) => (window as unknown as { __toolkit: { load: (o: unknown) => Promise<LoadResult> } }).__toolkit.load(o), { url, id });
      return { id, result };
    } catch (e) {
      throw new ToolError(`three.js could not load the model: ${cleanErr(e)}`, 'render_load_failed');
    }
  }

  async views(
    id: string,
    opts: {
      width: number;
      height: number;
      views: ViewSpec[];
      mode?: RenderMode;
      background?: string;
      frame?: Frame;
      animation?: { name?: string; index?: number; time?: number } | null;
      columns?: number;
      labels?: boolean;
      sheet?: boolean;
      returnViews?: boolean;
      fov?: number;
    },
  ): Promise<ViewsResult> {
    let r: { sheet: string | null; views: string[]; frame: Frame; animation: ViewsResult['animation']; ms: number; info: ViewsResult['info']; errors: string[] };
    try {
      r = await this.page.evaluate((o) => (window as unknown as { __toolkit: { views: (o: unknown) => typeof r } }).__toolkit.views(o), { id, ...opts });
    } catch (e) {
      throw new ToolError(`Rendering failed: ${cleanErr(e)}`, 'render_failed');
    }
    return { ...r, sheet: r.sheet ? dataUrlToBuffer(r.sheet) : null, views: r.views.map(dataUrlToBuffer) };
  }
}

function cleanErr(e: unknown): string {
  return String((e as Error)?.message ?? e)
    .replace(/^page\.evaluate: /, '')
    .replace(/^Error: /, '')
    .split('\n')[0];
}

interface WarmPage {
  context: BrowserContext;
  page: Page;
  session: RenderSession;
  uses: number;
  errors: string[];
}

const MAX_USES = 50;

async function openRendererPage(engine: RenderEngine, timeoutMs: number): Promise<WarmPage> {
  const browser = await engine.getBrowser();
  const context = await browser.newContext({ viewport: { width: 800, height: 600 }, serviceWorkers: 'block', acceptDownloads: false });
  let warm: WarmPage | null = null;
  await context.route('**/*', async (route) => {
    let u: URL;
    try {
      u = new URL(route.request().url());
    } catch {
      return route.abort('blockedbyclient');
    }
    try {
      if (u.origin === VIRTUAL_ORIGIN) {
        const st = serveStatic(u.pathname);
        if (st) return await route.fulfill({ status: 200, body: st.body, contentType: st.contentType });
      }
      if (warm) return await warm.session.handle(route, u);
      return await route.abort('blockedbyclient');
    } catch (e) {
      await route.fulfill({ status: 502, contentType: 'text/plain', body: String((e as Error).message ?? e) }).catch(() => {});
    }
  });
  const page = await context.newPage();
  page.on('popup', (p) => void p.close());
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('requestfailed', (r) => errors.push(`request failed: ${r.url()} ${r.failure()?.errorText ?? ''}`));
  // SwiftShader is CPU-bound: on a loaded machine, module loading and shader warm-up can take
  // a while. Give startup a share of the request budget and retry the page once.
  const readyTimeout = Math.max(30_000, Math.min(120_000, Math.floor(timeoutMs * 0.4)));
  let started = false;
  try {
    for (let attempt = 0; attempt < 2 && !started; attempt++) {
      await page.goto(`${VIRTUAL_ORIGIN}/renderer/render.html`, { waitUntil: 'load', timeout: readyTimeout });
      started = await page
        .waitForFunction(() => (window as unknown as { __toolkitReady?: boolean }).__toolkitReady === true, null, { timeout: readyTimeout, polling: 100 })
        .then(() => true)
        .catch(() => false);
    }
  } catch (e) {
    errors.push((e as Error).message.split('\n')[0]);
  }
  if (!started) {
    await context.close().catch(() => {});
    throw new ToolError(`The renderer page did not start (machine overloaded, or WebGL unavailable). ${[...new Set(errors)].slice(0, 5).join('; ')}`, 'renderer_start');
  }
  warm = { context, page, session: new RenderSession(page), uses: 0, errors };
  return warm;
}

/**
 * Run `fn` with a renderer session. Renderer pages are kept warm (three.js loaded, environment
 * map built, shaders compiled) and reused for up to 50 jobs; each job starts with no models and
 * every model is disposed when it ends. A page that errors or times out is closed, never reused.
 */
export async function withRenderSession<T>(engine: RenderEngine, timeoutMs: number, fn: (s: RenderSession) => Promise<T>, signal?: AbortSignal): Promise<T> {
  const release = await engine.acquireSlot(signal);
  let pool = engine.pools.get('renderer') as WarmPage[] | undefined;
  if (!pool) engine.pools.set('renderer', (pool = []));
  let warm: WarmPage | undefined;
  let healthy = false;
  let timer: NodeJS.Timeout | undefined;
  try {
    // One deadline for the whole job, page startup included; abort (timeout, client gone) stops it.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ToolError(`Rendering took longer than ${Math.round(timeoutMs / 1000)} s and was stopped.`, 'timeout')), timeoutMs);
      signal?.addEventListener('abort', () => reject(new ToolError('Cancelled.', 'cancelled')), { once: true });
    });
    timeout.catch(() => {});
    while ((warm = pool.pop()) && warm.page.isClosed()) warm = undefined;
    if (!warm) {
      const opening = openRendererPage(engine, timeoutMs);
      try {
        warm = await Promise.race([opening, timeout]);
      } catch (e) {
        // The deadline (or a cancel) won: close the page once it has finished opening.
        opening.then((w) => w.context.close().catch(() => {}), () => {});
        throw e;
      }
    }
    warm.uses++;
    warm.errors.length = 0;
    const result = await Promise.race([fn(warm.session), timeout]);
    healthy = true;
    return result;
  } finally {
    clearTimeout(timer);
    if (warm) {
      let reusable = healthy && warm.uses < MAX_USES && !warm.page.isClosed();
      if (reusable) {
        reusable = await warm.session
          .reset()
          .then(() => true)
          .catch(() => false);
      }
      if (reusable && engine.pools.get('renderer') === pool) pool.push(warm);
      else await warm.context.close().catch(() => {});
    }
    release();
  }
}

/**
 * Open one renderer page in the background and park it in the pool, so the first real render
 * does not pay for Chromium start, module loading and shader warm-up. Errors are ignored:
 * the real call will report them.
 */
export async function prewarm(engine: RenderEngine, timeoutMs: number): Promise<void> {
  // Once per engine (HTTP mode creates a server per request), and only when a slot is free now:
  // a prewarm never waits in the render queue.
  if (engine.prewarmStarted) return;
  const release = engine.tryAcquireSlot();
  if (!release) return;
  engine.prewarmStarted = true;
  try {
    let pool = engine.pools.get('renderer') as WarmPage[] | undefined;
    if (!pool) engine.pools.set('renderer', (pool = []));
    if (pool.length) return;
    const warm = await openRendererPage(engine, timeoutMs);
    if (engine.pools.get('renderer') === pool) pool.push(warm);
    else await warm.context.close().catch(() => {});
  } catch {
    /* ignored */
  } finally {
    release();
  }
}

/** Join frames into an animated WebP or GIF. */
export async function encodeAnimation(frames: Buffer[], format: 'webp' | 'gif', fps: number): Promise<Buffer> {
  const delay = Math.round(1000 / fps);
  const img = sharp(frames, { join: { animated: true } });
  return format === 'gif' ? img.gif({ loop: 0, delay, effort: 7 }).toBuffer() : img.webp({ loop: 0, delay, quality: 80 }).toBuffer();
}
