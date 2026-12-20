import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Route } from 'playwright-core';
import { ToolError } from '../config.js';
import { PACKAGE_ROOT, dataUrlToBuffer } from '../render/engine.js';
import { guardedFetch, hostMatches, isLoopbackHost } from '../security/ssrf.js';
import type { ToolEnv, ToolOutput } from './types.js';


/** GLTFLoader's errors for a compressed glTF loaded without its decoder (three r150+), and the fix. */
const MISSING_DECODERS = [
  {
    re: /setMeshoptDecoder must be called/,
    ext: 'EXT_meshopt_compression',
    name: 'meshopt decoder',
    fix: "import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'; then loader.setMeshoptDecoder(MeshoptDecoder) before loader.load(). React Three Fiber: useGLTF(url, true, true). generate_embed writes this for you.",
  },
  {
    re: /No DRACOLoader instance provided/,
    ext: 'KHR_draco_mesh_compression',
    name: 'DRACOLoader',
    fix: "import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'; then loader.setDRACOLoader(new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@<your version>/examples/jsm/libs/draco/gltf/')). React Three Fiber: useGLTF(url, true). generate_embed writes this for you.",
  },
  {
    re: /setKTX2Loader must be called/,
    ext: 'KHR_texture_basisu (KTX2 textures)',
    name: 'KTX2Loader',
    fix: "import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'; then loader.setKTX2Loader(new KTX2Loader().setTranscoderPath('https://cdn.jsdelivr.net/npm/three@<your version>/examples/jsm/libs/basis/').detectSupport(renderer)). generate_embed writes this for you.",
  },
] as const;

export interface ScreenshotArgs {
  url: string;
  probe?: boolean;
  selector?: string;
  wait_ms?: number;
  max_load_ms?: number;
  viewport?: { width: number; height: number };
}

interface LoadState {
  settled: boolean;
  ms: number;
  pendingRequests: Array<{ url: string; ms: number }>;
  /** Long-lived non-asset requests still open (not waited for). */
  openRequests: number;
  loading: Array<{ url: string; ms: number }>;
}

interface Finding {
  id: string;
  severity: 'error' | 'warning' | 'info';
  message: string;
  fix: string;
}

interface Snapshot {
  image: string | null;
  canvas: { width: number; height: number; cssWidth: number; cssHeight: number; id: string | null; className: string | null } | null;
  canvases: Array<{ width: number; height: number; cssWidth: number; cssHeight: number; webgl: string | null }>;
  pixels: { distinctColors: number; transparentFraction: number; dominant: string | null; dominantFraction: number; error?: string } | null;
  three: Record<string, unknown> | null;
  babylon: Array<Record<string, unknown>> | null;
  probes: Finding[];
  glErrors: Array<{ frame: number; error: string }>;
  rafFrames: number;
  webglContexts: number;
  lostContexts: number;
}

const ASSET_EXT = /\.(glb|gltf|bin|ktx2|basis|drc|wasm|hdr|exr|png|jpe?g|webp|avif|fbx|obj|mtl|stl|ply|usdz|mp3|ogg|wav)(\?|$)/i;
// Resource types that can legitimately stay open (long-poll, streaming); see the settle loop.
const LONG_LIVED_TYPES = new Set(['fetch', 'xhr', 'other', 'ping']);
const STRIP_HEADERS = new Set(['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'strict-transport-security', 'alt-svc']);
let probeSource: string | null = null;
/**
 * Local mode only: per page URL, a digest of everything same-origin the page loaded at the previous
 * call. When it is unchanged and the page still has errors, the agent's fix has not reached the page
 * (seen live: an agent printed the fixed code in its reply, never wrote it, then re-checked).
 */
const lastSeen = new Map<string, { digest: string; at: number; files: number }>();
const SOURCE_TYPES = new Set(['document', 'script', 'stylesheet']);

export function checkScreenshotUrl(raw: string, mode: 'local' | 'remote', allowHosts: string[]): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ToolError(`Not a valid URL: ${raw}`, 'bad_url');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ToolError('Only http(s) pages can be opened.', 'bad_url');
  if (u.username || u.password) throw new ToolError('URLs with credentials are not allowed.', 'bad_url');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const allowed = hostMatches(host, allowHosts) || (mode === 'local' && (isLoopbackHost(host) || host === '0.0.0.0'));
  if (!allowed) {
    throw new ToolError(
      mode === 'local'
        ? `screenshot_scene opens localhost dev servers only (got ${host}). To allow another host, start the server with --allow-host ${host} (or THREE_WS_3D_ALLOW_HOSTS=${host}).`
        : `This hosted server only opens these hosts: ${allowHosts.join(', ') || '(none)'}. Run the toolkit locally (npx -y @three-ws/3d-toolkit) to debug your own dev server.`,
      'host_not_allowed',
    );
  }
  return u;
}

/** True when a main-frame navigation to this URL is allowed (same rule as the starting URL). */
function navigationAllowed(u: URL, mode: 'local' | 'remote', allowHosts: string[]): boolean {
  try {
    checkScreenshotUrl(u.toString(), mode, allowHosts);
    return true;
  } catch {
    return false;
  }
}

export async function screenshotSceneTool(env: ToolEnv, args: ScreenshotArgs): Promise<ToolOutput> {
  const { config } = env;
  const L = config.limits;
  const target = checkScreenshotUrl(args.url, config.mode, config.allowHosts);
  const probe = args.probe !== false;
  const pageTimeoutMs = Math.min(L.requestTimeoutMs, 120_000);
  // The page budget must hold navigation (30 s), the canvas (15 s), the first frames (10 s), the
  // load wait, the extra wait and the read-back (10 s): cap the two waits so the sum fits.
  const maxLoadMs = Math.min(Math.max(args.max_load_ms ?? 20_000, 0), 60_000, Math.max(pageTimeoutMs - 65_000, 5_000));
  const waitMs = Math.min(Math.max(args.wait_ms ?? 500, 0), 30_000, Math.max(pageTimeoutMs - 65_000 - maxLoadMs, 0));
  const viewport = args.viewport ?? { width: 1280, height: 800 };
  probeSource ??= fs.readFileSync(path.join(PACKAGE_ROOT, 'renderer', 'probe.js'), 'utf8');

  const consoleMsgs: Array<{ type: string; text: string }> = [];
  const pageErrors: string[] = [];
  const failed: Array<{ url: string; error: string }> = [];
  const badResponses: Array<{ url: string; status: number; contentType: string }> = [];
  const netFindings: Finding[] = [];
  const decoderFindings: Finding[] = [];
  const seen = new Set<string>();
  // Same-origin responses: sources (HTML, scripts, styles) by content hash, other files by size and
  // validators, so a re-exported model or texture also counts as a change.
  const trackChanges = config.mode !== 'remote';
  const loaded: Array<Promise<string | null>> = [];
  const pushConsole = (type: string, text: string) => {
    const key = `${type}:${text}`;
    if (seen.has(key) || consoleMsgs.length >= 40) return;
    seen.add(key);
    consoleMsgs.push({ type, text: text.length > 600 ? text.slice(0, 600) + '…' : text });
  };

  // Remote mode: every request is proxied through the SSRF guard; nothing goes out directly.
  const blockedNavigations: string[] = [];
  // A page may redirect or navigate itself elsewhere; the main frame must stay on allowed hosts.
  const navigationGuard = (route: Route, u: URL): boolean => {
    const req = route.request();
    if (req.isNavigationRequest() && req.frame().parentFrame() === null && !navigationAllowed(u, config.mode, config.allowHosts)) {
      if (blockedNavigations.length < 10) blockedNavigations.push(u.toString());
      void route.abort('blockedbyclient');
      return false;
    }
    return true;
  };
  const remoteHandler = async (route: Route, u: URL) => {
    if (!navigationGuard(route, u)) return;
    const req = route.request();
    if (req.method() !== 'GET' && req.method() !== 'HEAD') return route.abort('blockedbyclient');
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const trusted = hostMatches(host, config.allowHosts);
    try {
      const res = await guardedFetch(u.toString(), {
        maxBytes: L.maxInputBytes,
        timeoutMs: L.fetchTimeoutMs,
        maxRedirects: L.maxRedirects,
        allowHttp: trusted,
        trustedHosts: config.allowHosts,
        passThroughStatus: true,
        // Hand redirects to Chromium, so each hop comes back through this handler and the
        // navigation guard (an open redirect on an allowed host cannot leave the allowlist).
        noFollow: true,
        signal: env.signal,
        resolve: env.resolve,
        headers: { accept: req.headers()['accept'] ?? '*/*' },
      });
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) if (!STRIP_HEADERS.has(k.toLowerCase())) headers[k] = v;
      return route.fulfill({ status: res.status, headers, body: Buffer.from(res.bytes) });
    } catch (e) {
      failed.push({ url: u.toString(), error: (e as Error).message });
      return route.abort('blockedbyclient');
    }
  };
  const localHandler = async (route: Route, u: URL) => {
    if (!navigationGuard(route, u)) return;
    return route.continue();
  };

  // Requests in flight (WebSockets and event streams never finish, so they are not counted).
  const inflight = new Map<Request, number>();
  let lastNetActivity = Date.now();

  const t0 = Date.now();
  const snap = await env.engine.withPage(
    { timeoutMs: pageTimeoutMs, viewport, handler: config.mode === 'remote' ? remoteHandler : localHandler, signal: env.signal },
    async (page, context) => {
      if (config.mode === 'remote') await context.routeWebSocket(/.*/, (ws) => ws.close({ code: 1008, reason: 'blocked by 3d-toolkit' }));
      await page.addInitScript({ content: probeSource! });
      page.on('console', (m) => {
        if (m.type() !== 'error' && m.type() !== 'warning') return;
        const loc = m.location();
        const where = loc?.url ? ` (${loc.url.replace(target.origin, '')}${loc.lineNumber ? `:${loc.lineNumber + 1}` : ''}${loc.columnNumber ? `:${loc.columnNumber + 1}` : ''})` : '';
        pushConsole(m.type(), m.text() + where);
      });
      page.on('pageerror', (e) => {
        if (pageErrors.length < 20) pageErrors.push(String(e.message ?? e).slice(0, 600));
      });
      page.on('request', (r) => {
        const t = r.resourceType();
        if (t === 'websocket' || t === 'eventsource' || r.url().startsWith('data:')) return;
        inflight.set(r, Date.now());
        lastNetActivity = Date.now();
      });
      page.on('requestfinished', (r) => {
        if (inflight.delete(r)) lastNetActivity = Date.now();
      });
      page.on('requestfailed', (r) => {
        if (inflight.delete(r)) lastNetActivity = Date.now();
        if (failed.length < 40) failed.push({ url: r.url(), error: r.failure()?.errorText ?? 'failed' });
      });
      page.on('response', (r) => {
        const ct = r.headers()['content-type'] ?? '';
        const url = r.url();
        if (trackChanges && loaded.length < 300 && sameOrigin(url, target)) {
          const key = `${r.status()} ${url.split('#')[0]}`;
          const h = r.headers();
          if (SOURCE_TYPES.has(r.request().resourceType()) && r.status() < 300) {
            loaded.push(r.body().then((b) => `${key} ${createHash('sha256').update(b).digest('hex')}`, () => `${key} unreadable`));
          } else {
            loaded.push(Promise.resolve(`${key} ${h['content-length'] ?? ''} ${h['etag'] ?? ''} ${h['last-modified'] ?? ''}`));
          }
        }
        if (r.status() >= 400 && badResponses.length < 40) badResponses.push({ url, status: r.status(), contentType: ct });
        else if (ASSET_EXT.test(url) && /text\/html/i.test(ct) && r.status() < 300) {
          netFindings.push({
            id: 'html_instead_of_asset',
            severity: 'error',
            message: `${url} returned an HTML page (${ct}) instead of the asset.`,
            fix: 'The file is not where the code asks for it, and the dev server answered with its index.html fallback. Put the file in public/ (Vite, CRA, Next) and use an absolute path like "/models/x.glb", or import the URL (import url from "./x.glb?url").',
          });
        } else if (/\.wasm(\?|$)/i.test(url) && r.status() < 300 && !/application\/wasm/i.test(ct)) {
          netFindings.push({ id: 'wasm_mime', severity: 'warning', message: `${url} is served as "${ct || 'no content type'}" instead of application/wasm.`, fix: 'Serve .wasm files with Content-Type: application/wasm (Draco/Basis decoders fall back to slower paths or fail).' });
        }
      });
      try {
        await page.goto(target.toString(), { waitUntil: 'load', timeout: 30_000 });
      } catch (e) {
        throw new ToolError(`Could not open ${target}: ${(e as Error).message.split('\n')[0]}. Is the dev server running?`, 'navigation_failed');
      }
      const selector = args.selector ?? 'canvas';
      await page.waitForSelector(selector, { state: 'attached', timeout: 15_000 }).catch(() => {});
      // Wait until three.js has drawn a few frames (or the page has run ~30 animation frames).
      await page
        .waitForFunction(
          () => {
            const p = (window as unknown as { __threeWs3dToolkitProbe?: { state: { renderers: Array<{ frames: number }>; rafFrames: number } } }).__threeWs3dToolkitProbe;
            if (!p) return true;
            return p.state.renderers.some((r) => r.frames >= 3) || p.state.rafFrames >= 30;
          },
          null,
          { timeout: 10_000, polling: 100 },
        )
        .catch(() => {});
      // Then wait until the page has settled: no requests in flight for 500 ms, no three.js loader
      // items pending (GLTFLoader ends its item after parsing, decoding and the page's onLoad), and
      // what the renderer draws unchanged for 500 ms. A big model can take many seconds; probing
      // before it arrives would report an empty scene instead of the real problem.
      const settleStart = Date.now();
      let settle: LoadState;
      for (;;) {
        const now = Date.now();
        const st = (await page
          .evaluate(() => (window as unknown as { __threeWs3dToolkitProbe?: { settle: () => unknown } }).__threeWs3dToolkitProbe?.settle() ?? null)
          .catch(() => null)) as { loading: Array<{ url: string; ms: number }>; renderStableMs: number | null } | null;
        // Requests that hold the capture: anything that looks like an asset, documents, scripts and
        // styles, and every request younger than 3 s. A fetch/XHR to a non-asset URL that has been
        // open for 3 s (long-poll, event stream over fetch, analytics) does not; three.js loaders
        // that fetch from such URLs are still waited for through their LoadingManager items.
        const blocking = [...inflight.entries()].filter(([r, at]) => now - at < 3000 || ASSET_EXT.test(r.url()) || !LONG_LIVED_TYPES.has(r.resourceType()));
        const netIdle = blocking.length === 0 && now - lastNetActivity >= 500;
        const loadersIdle = !st || st.loading.length === 0;
        // A scene whose draw counts keep changing (particles, streaming) cannot be "stable"; 3 s of
        // network and loader quiet is enough for those.
        const drawn = !st || st.renderStableMs === null || st.renderStableMs >= 500 || now - lastNetActivity >= 3000;
        const timedOut = now - settleStart >= maxLoadMs;
        if ((netIdle && loadersIdle && drawn) || timedOut) {
          settle = {
            settled: !timedOut || (netIdle && loadersIdle && drawn),
            ms: now - settleStart,
            pendingRequests: blocking.slice(0, 10).map(([r, at]) => ({ url: r.url().slice(0, 300), ms: now - at })),
            openRequests: inflight.size - blocking.length,
            loading: st?.loading.slice(0, 10) ?? [],
          };
          break;
        }
        await page.waitForTimeout(250);
      }
      if (waitMs) await page.waitForTimeout(waitMs);
      const s = (await page.evaluate(
        (o) => (window as unknown as { __threeWs3dToolkitProbe: { snapshot: (o: unknown) => unknown } }).__threeWs3dToolkitProbe.snapshot(o),
        { probe, selector: args.selector },
      )) as Snapshot;
      let fallback: Buffer | null = null;
      if (!s.image) {
        fallback = await page.screenshot({ timeout: 8_000, animations: 'disabled' }).catch(() => null);
      }
      const files = (await Promise.race([Promise.all(loaded), new Promise<null>((r) => setTimeout(() => r(null), 3000))])) ?? null;
      return { s, fallback, settle, files };
    },
  );
  const s = snap.s;
  const settle = snap.settle;

  // Still loading when the capture was taken: say so, and do not blame the scene for being empty.
  const stillLoading = !settle.settled && (settle.pendingRequests.length > 0 || settle.loading.length > 0);
  if (stillLoading) {
    const items = [...settle.pendingRequests.map((p) => `${p.url} (request open ${(p.ms / 1000).toFixed(1)} s)`), ...settle.loading.map((l) => `${l.url} (three.js loader busy ${(l.ms / 1000).toFixed(1)} s)`)];
    netFindings.push({
      id: 'still_loading',
      severity: 'warning',
      message: `The page was still loading after ${(settle.ms / 1000).toFixed(1)} s, so the capture shows it mid-load: ${[...new Set(items)].slice(0, 5).join('; ')}.`,
      fix: 'Call again with a larger max_load_ms (up to 60000) to see the loaded scene. If real users wait this long too, the asset is too heavy: inspect_model shows what is big, optimize_model shrinks it.',
    });
    for (const f of s.probes) {
      if (f.id === 'empty_scene') {
        f.severity = 'info';
        f.message = 'Nothing is drawn yet, but assets were still loading (see still_loading), so this is not necessarily a bug.';
      }
    }
  }

  // Network-level findings that explain blank scenes.
  for (const b of badResponses) {
    if (ASSET_EXT.test(b.url)) netFindings.push({ id: 'asset_http_error', severity: 'error', message: `HTTP ${b.status} for ${b.url}.`, fix: 'The asset URL is wrong or the file is missing. Paths are relative to the page (or to the .gltf for its textures).' });
  }
  for (const f of failed) {
    const cors = consoleMsgs.some((m) => m.text.includes(f.url) && /CORS/i.test(m.text));
    if (cors) netFindings.push({ id: 'cors', severity: 'error', message: `Blocked by CORS: ${f.url}.`, fix: 'The server hosting the asset must send Access-Control-Allow-Origin, or serve the asset from the same origin as the page.' });
    else if (ASSET_EXT.test(f.url)) netFindings.push({ id: 'asset_request_failed', severity: 'error', message: `Request failed (${f.error}): ${f.url}.`, fix: 'Check the URL and that the server is reachable.' });
  }
  if (s.glErrors.length) netFindings.push({ id: 'webgl_errors', severity: 'warning', message: `WebGL reported errors: ${[...new Set(s.glErrors.map((e) => e.error))].join(', ')} (first at frame ${s.glErrors[0].frame}).`, fix: 'Look for shader compile errors in the console (THREE.WebGLProgram) and invalid texture/buffer sizes.' });
  if (s.webglContexts === 0 && s.canvases.length > 0) netFindings.push({ id: 'no_webgl_context', severity: s.three ? 'error' : 'info', message: 'No WebGL context was created on this page.', fix: 'If the page uses WebGPU only, its canvas is captured but WebGL probes do not apply. Otherwise the renderer failed to start; check page errors.' });
  if (s.canvases.length === 0) netFindings.push({ id: 'no_canvas', severity: 'error', message: 'The page has no <canvas> element.', fix: 'The 3D component did not mount: check page errors below, and that the route renders it.' });
  // GLTFLoader rejects a compressed model whose decoder was never set up: the scene stays empty and
  // the only trace is a console error. Name the decoder and give the line that fixes it.
  const logText = [...consoleMsgs.map((m) => m.text), ...pageErrors].join('\n');
  for (const d of MISSING_DECODERS) {
    if (d.re.test(logText)) decoderFindings.push({ id: 'missing_decoder', severity: 'error', message: `The model uses ${d.ext}, but the GLTFLoader has no ${d.name}, so it rejected the file and nothing was added to the scene.`, fix: d.fix });
  }
  if (pageErrors.length) netFindings.push({ id: 'page_errors', severity: 'error', message: `${pageErrors.length} uncaught error(s); the first: ${pageErrors[0]}`, fix: 'Fix the exception; code after it (often the render loop) never ran.' });
  if (s.pixels && !s.pixels.error && probe && s.pixels.distinctColors <= 1 && (s.pixels.dominantFraction > 0.98 || s.pixels.transparentFraction > 0.98)) {
    netFindings.push({ id: 'uniform_output', severity: 'info', message: s.pixels.transparentFraction > 0.98 ? 'The canvas is fully transparent: nothing was drawn.' : `The canvas is a single color (${s.pixels.dominant}).`, fix: 'See the other findings for the cause.' });
  }

  const findings = probe ? [...decoderFindings, ...s.probes, ...dedupe(netFindings)] : [...s.probes];
  const rank = { error: 0, warning: 1, info: 2 } as const;
  findings.sort((a, b) => rank[a.severity] - rank[b.severity]);
  const errors = findings.filter((f) => f.severity === 'error');

  let unchanged: { secondsAgo: number; files: number } | null = null;
  if (trackChanges && snap.files?.length) {
    const lines = (snap.files.filter(Boolean) as string[]).sort();
    const digest = createHash('sha256').update(lines.join('\n')).digest('hex');
    const key = target.toString();
    const prev = lastSeen.get(key);
    if (prev && prev.digest === digest && errors.length) unchanged = { secondsAgo: Math.round((Date.now() - prev.at) / 1000), files: lines.length };
    lastSeen.delete(key);
    lastSeen.set(key, { digest, at: Date.now(), files: lines.length });
    if (lastSeen.size > 50) lastSeen.delete(lastSeen.keys().next().value!);
  }

  const L2: string[] = [];
  L2.push(
    `Opened ${target} in headless Chromium (${viewport.width}x${viewport.height}) in ${((Date.now() - t0) / 1000).toFixed(1)} s` +
      (settle.settled ? `; waited ${(settle.ms / 1000).toFixed(1)} s for assets and loaders to finish` : `; stopped waiting for assets after ${(settle.ms / 1000).toFixed(1)} s (max_load_ms)`) +
      (settle.openRequests ? ` (${settle.openRequests} long-lived non-asset request(s) still open, not waited for).` : '.'),
  );
  if (s.canvas) L2.push(`Captured canvas${s.canvas.id ? ` #${s.canvas.id}` : ''}: drawing buffer ${s.canvas.width}x${s.canvas.height}, shown at ${s.canvas.cssWidth}x${s.canvas.cssHeight} CSS px. ${s.canvases.length} canvas(es), ${s.webglContexts} WebGL context(s)${s.lostContexts ? `, ${s.lostContexts} lost` : ''}.`);
  if (s.pixels && !s.pixels.error) L2.push(`Pixels: ${s.pixels.distinctColors} distinct colors, ${(s.pixels.transparentFraction * 100).toFixed(0)}% transparent, dominant ${s.pixels.dominant} (${(s.pixels.dominantFraction * 100).toFixed(0)}%).`);
  if (s.three) {
    const t = s.three as Record<string, unknown> & { render?: Record<string, number>; memory?: Record<string, number>; camera?: Record<string, unknown> };
    L2.push(
      `three.js r${t.revision ?? '?'}: ${t.frames} frames rendered${t.render ? `; renderer.info: ${t.render.calls} draw calls, ${Number(t.render.triangles).toLocaleString('en-US')} triangles` : ''}${t.memory ? `, ${t.memory.geometries} geometries, ${t.memory.textures} textures` : ''}${t.programs !== null && t.programs !== undefined ? `, ${t.programs} shader programs` : ''}${t.camera ? `; camera ${t.camera.type} fov ${t.camera.fov} near ${t.camera.near} far ${t.camera.far} at (${(t.camera.position as number[] | undefined)?.join(', ')})` : ''}.`,
    );
    if ((s.three as { isWebGPU?: boolean }).isWebGPU) L2.push('This page uses WebGPURenderer. The canvas, console and network checks apply; the scene probes (camera, lights, textures, color space) also run, but WebGL error sampling does not.');
  } else if (s.babylon?.length) {
    L2.push(`Babylon.js: ${JSON.stringify(s.babylon)}`);
  } else {
    L2.push('No three.js renderer detected (three.js ≥ r117 announces itself through __THREE_DEVTOOLS__). The canvas is still captured; three.js-specific probes did not run.');
  }
  if (probe) {
    if (!findings.length) L2.push('', 'Probe: no problems found.');
    else {
      if (unchanged) {
        L2.push(
          '',
          `Unchanged: nothing this page loads (${unchanged.files} same-origin files: HTML, scripts, styles, models) changed since the previous screenshot_scene call for this URL ${unchanged.secondsAgo} s ago, and it still has the error(s) below. If you meant to fix it, the fix has not reached the page: write the change to the file with your editing tool (code shown only in a reply changes nothing), check that it is the file this page loads, and that the dev server is not serving an old build.`,
        );
      }
      L2.push('', errors.length ? `Probe: ${errors.length} problem(s) that can explain a blank or wrong canvas. Most likely cause first:` : 'Probe findings:');
      for (const f of findings) L2.push(`- [${f.severity}] ${f.id}: ${f.message}\n  Fix: ${f.fix}`);
    }
  }
  if (consoleMsgs.length) L2.push('', 'Console:', ...consoleMsgs.map((m) => `- ${m.type}: ${m.text}`));
  if (pageErrors.length) L2.push('', 'Page errors:', ...pageErrors.map((m) => `- ${m}`));
  if (badResponses.length) L2.push('', 'HTTP errors:', ...badResponses.map((b) => `- ${b.status} ${b.url}`));
  if (failed.length) L2.push('', 'Failed requests:', ...failed.map((f) => `- ${f.error}: ${f.url}`));
  if (blockedNavigations.length) L2.push('', 'Blocked navigations (the page tried to leave the allowed hosts):', ...blockedNavigations.map((u) => `- ${u}`));

  const images: ToolOutput['images'] = [];
  if (s.image) images.push({ data: dataUrlToBuffer(s.image), mimeType: 'image/png' });
  else if (snap.fallback) {
    images.push({ data: snap.fallback, mimeType: 'image/png' });
    L2.push('', 'The canvas could not be read back (zero size or missing), so this is a screenshot of the whole page.');
  }
  return {
    text: L2.join('\n'),
    images,
    data: { url: target.toString(), findings, ...(unchanged ? { unchangedSinceLastCall: unchanged } : {}), load: settle, three: s.three, babylon: s.babylon, canvas: s.canvas, pixels: s.pixels, console: consoleMsgs, pageErrors, httpErrors: badResponses, failedRequests: failed, glErrors: s.glErrors },
  };
}

function sameOrigin(url: string, target: URL): boolean {
  try {
    return new URL(url).origin === target.origin;
  } catch {
    return false;
  }
}

function dedupe(list: Finding[]): Finding[] {
  const seen = new Set<string>();
  return list.filter((f) => {
    const k = `${f.id}:${f.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
