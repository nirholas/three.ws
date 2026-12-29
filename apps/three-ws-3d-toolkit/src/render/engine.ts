import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page, type Route } from 'playwright-core';
import { ToolError, type ToolkitConfig } from '../config.js';
import { VERSION } from '../version.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

/** Package root: works from src/ (tests) and dist/ (published). */
export const PACKAGE_ROOT = [path.resolve(here, '..', '..'), path.resolve(here, '..')].find((p) => fs.existsSync(path.join(p, 'renderer', 'render.js')))!;
// three's exports map hides package.json; its main entry lives in build/.
export const THREE_ROOT = path.resolve(path.dirname(require.resolve('three')), '..');
export const VIRTUAL_ORIGIN = 'http://toolkit.invalid';

export const GL_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--disable-dev-shm-usage',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-sync',
  '--no-first-run',
  '--mute-audio',
  '--disable-features=MediaRouter,OptimizationHints,Translate,NetworkPrediction',
  // Requests that do not go through Playwright routing: keep WebRTC off the raw network and no DNS prefetch.
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--dns-prefetch-disable',
];

const SYSTEM_CANDIDATES = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

const MIME: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.html': 'text/html',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};
export const mimeFor = (p: string) => MIME[path.extname(p).toLowerCase()] ?? 'application/octet-stream';

class Semaphore {
  private queue: Array<() => void> = [];
  constructor(
    private free: number,
    private maxWaiting = 32,
  ) {}
  /** A slot if one is free right now (and nobody is waiting), else null. */
  tryAcquire(): (() => void) | null {
    if (this.free <= 0 || this.queue.length) return null;
    this.free--;
    return this.releaser();
  }
  /** Wait for a slot. Rejects when the signal aborts (the waiter is dropped) or the queue is full. */
  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) throw new ToolError('Cancelled before it started.', 'cancelled');
    if (this.free > 0) {
      this.free--;
    } else {
      if (this.queue.length >= this.maxWaiting) throw new ToolError('Too many renders are queued. Retry shortly.', 'busy');
      await new Promise<void>((resolve, reject) => {
        const waiter = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        const onAbort = () => {
          const i = this.queue.indexOf(waiter);
          if (i >= 0) this.queue.splice(i, 1);
          reject(new ToolError('Cancelled while waiting for a render slot.', 'cancelled'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.queue.push(waiter);
      });
    }
    return this.releaser();
  }
  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.queue.shift();
      if (next) next();
      else this.free++;
    };
  }
}

/** Serve the renderer page and three.js files from disk; nothing else. */
export function serveStatic(pathname: string): { body: Buffer; contentType: string } | null {
  let file: string | null = null;
  if (pathname.startsWith('/three/build/') || pathname.startsWith('/three/examples/jsm/')) {
    file = path.join(THREE_ROOT, pathname.slice('/three/'.length));
    if (!file.startsWith(THREE_ROOT + path.sep)) return null;
  } else if (pathname.startsWith('/renderer/')) {
    file = path.join(PACKAGE_ROOT, pathname);
    if (!file.startsWith(path.join(PACKAGE_ROOT, 'renderer') + path.sep)) return null;
  }
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  return { body: fs.readFileSync(file), contentType: mimeFor(file) };
}

/**
 * What a launch error says when Chromium stopped because it could not start its sandbox. Playwright words only
 * some of these itself; an installed Chrome with a setuid helper stops with the helper's own messages.
 */
const SANDBOX_FAILED = /sandboxing failed|s(et)?uid sandbox|failed to move to new namespace|FATAL:\S*(sandbox\/linux|credentials\.cc)/i;

export type RouteHandler = (route: Route, url: URL) => Promise<void>;

/**
 * One shared headless Chromium for the whole server. Each job gets a fresh, isolated browser
 * context (no shared cookies, cache or storage) that is closed when the job ends.
 */
export class RenderEngine {
  private browser: Promise<Browser> | null = null;
  private sem: Semaphore;
  private sandboxed = true;

  constructor(private config: ToolkitConfig) {
    this.sem = new Semaphore(config.renderConcurrency);
  }

  private async launch(): Promise<Browser> {
    const explicit = this.config.chromiumPath || process.env.THREE_WS_3D_CHROMIUM || undefined;
    const noSandbox = process.env.THREE_WS_3D_NO_SANDBOX === '1';
    const tries: Array<string | undefined> = explicit ? [explicit] : [undefined, ...SYSTEM_CANDIDATES.filter((p) => fs.existsSync(p))];
    const errors: string[] = [];
    let sandboxFailed = false;
    for (const exe of tries) {
      try {
        // The browser opens models and pages from anywhere, so it never runs without its sandbox unasked.
        const b = await chromium.launch({ headless: true, executablePath: exe, args: GL_ARGS, chromiumSandbox: !noSandbox, timeout: 60_000 });
        this.sandboxed = !noSandbox;
        b.on('disconnected', () => {
          this.browser = null;
        });
        return b;
      } catch (e) {
        // A host may allow the sandbox for one browser and not another (Ubuntu does for an installed Chrome), so go on to the next.
        const blocked = !noSandbox && SANDBOX_FAILED.test((e as Error).message);
        sandboxFailed ||= blocked;
        errors.push(`${exe ?? 'playwright chromium'}${noSandbox ? ' (no sandbox)' : ''}: ${blocked ? 'could not start its sandbox' : (e as Error).message.split('\n')[0]}`);
      }
    }
    if (sandboxFailed) {
      throw new ToolError(
        `Chromium is installed, but this host does not let it start its sandbox (usual in Docker, and on Linux systems that restrict user namespaces, such as Ubuntu 23.10 and later). Allow user namespaces for Chromium, point --chromium or THREE_WS_3D_CHROMIUM at a Chrome/Chromium that may start its sandbox, or set THREE_WS_3D_NO_SANDBOX=1 in this server's environment to render without the sandbox.\nAttempts:\n- ${errors.join('\n- ')}`,
        'no_sandbox',
      );
    }
    throw new ToolError(
      `Could not start headless Chromium, which rendering needs. Install it once with:\n  npx -y @three-ws/3d-toolkit@${VERSION} install-browser\nor point THREE_WS_3D_CHROMIUM at a Chrome/Chromium executable.\nAttempts:\n- ${errors.join('\n- ')}`,
      'no_browser',
    );
  }

  /** Take one rendering slot (bounded by renderConcurrency). Call the returned function to give it back. */
  acquireSlot(signal?: AbortSignal): Promise<() => void> {
    return this.sem.acquire(signal);
  }

  /** A rendering slot if one is free right now, else null (never queues). */
  tryAcquireSlot(): (() => void) | null {
    return this.sem.tryAcquire();
  }

  /** Set once a background prewarm has started for this engine. */
  prewarmStarted = false;

  /** Warm pages kept by higher layers (e.g. the renderer page pool), closed with the engine. */
  readonly pools = new Map<string, unknown[]>();

  get isSandboxed(): boolean {
    return this.sandboxed;
  }

  async getBrowser(): Promise<Browser> {
    if (!this.browser) {
      this.browser = this.launch().catch((e) => {
        this.browser = null;
        throw e;
      });
    }
    return this.browser;
  }

  /**
   * Run `fn` with a new page in a fresh context. `handler` answers requests that are not
   * renderer/three.js static files. Requests nobody answers are aborted.
   */
  async withPage<T>(
    opts: { handler?: RouteHandler; timeoutMs: number; viewport?: { width: number; height: number }; serviceWorkers?: 'block' | 'allow'; signal?: AbortSignal },
    fn: (page: Page, context: BrowserContext) => Promise<T>,
  ): Promise<T> {
    const release = await this.sem.acquire(opts.signal);
    let context: BrowserContext | null = null;
    let timer: NodeJS.Timeout | undefined;
    try {
      const browser = await this.getBrowser();
      context = await browser.newContext({
        viewport: opts.viewport ?? { width: 800, height: 600 },
        serviceWorkers: opts.serviceWorkers ?? 'block',
        acceptDownloads: false,
        bypassCSP: false,
        javaScriptEnabled: true,
      });
      await context.route('**/*', async (route) => {
        let u: URL;
        try {
          u = new URL(route.request().url());
        } catch {
          return route.abort('blockedbyclient');
        }
        try {
          if (u.origin === VIRTUAL_ORIGIN) {
            const s = serveStatic(u.pathname);
            if (s) return route.fulfill({ status: 200, body: s.body, contentType: s.contentType });
          }
          if (opts.handler) return await opts.handler(route, u);
          return await route.abort('blockedbyclient');
        } catch (e) {
          try {
            await route.fulfill({ status: 502, contentType: 'text/plain', body: String((e as Error).message ?? e) });
          } catch {
            /* route already handled or page gone */
          }
        }
      });
      const page = await context.newPage();
      page.on('popup', (p) => void p.close());
      const work = fn(page, context);
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ToolError(`Rendering took longer than ${Math.round(opts.timeoutMs / 1000)} s and was stopped.`, 'timeout')), opts.timeoutMs);
        opts.signal?.addEventListener('abort', () => reject(new ToolError('Cancelled.', 'cancelled')), { once: true });
      });
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
      if (context) await context.close().catch(() => {});
      release();
    }
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    this.pools.clear();
    // A browser that never launched (no Chromium installed) has nothing to close.
    if (b) await b.then((browser) => browser.close()).catch(() => {});
  }
}

export function dataUrlToBuffer(dataUrl: string): Buffer {
  const i = dataUrl.indexOf(',');
  return Buffer.from(dataUrl.slice(i + 1), 'base64');
}
