import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod';
import { fmtFileSize, isBroadRoot, rootProblem as findRootProblem, ToolError, type ToolkitConfig } from './config.js';
import { BlockedWorkspace, Workspace } from './security/paths.js';
import type { ResolveFn } from './security/ssrf.js';
import type { RenderEngine } from './render/engine.js';
import { BUDGETS, type BudgetName } from './tools/budget.js';
import type { ToolEnv, ToolOutput } from './tools/types.js';
import { VERSION } from './version.js';

// Heavy modules (Playwright, sharp, glTF-Transform, the Khronos validator) are imported on first
// use, so the server answers `initialize` fast even on a cold `npx` start.

export interface ServerOptions {
  /** Share one browser engine between servers (HTTP mode). Created lazily when omitted. */
  engine?: RenderEngine;
  resolve?: ResolveFn;
  /** Aborts every tool call of this server (HTTP mode: the request's lifetime). */
  signal?: AbortSignal;
  /** Ask the client for its workspace through MCP roots (default true; stateless HTTP cannot). */
  clientRoots?: boolean;
  /** Called with each tool call's work, which may outlive the response after a cancel (HTTP mode counts it). */
  trackWork?: (work: Promise<unknown>) => void;
  /**
   * Hosted mode: turn a produced file into a short-lived download URL. Without it (or when it
   * returns null) the file goes back as an embedded MCP resource.
   */
  publishBlob?: (blob: { uri: string; mimeType: string; data: Buffer }) => { url: string; name: string; expiresAt: number } | null;
  /** HTTP mode: the request's User-Agent. Stateless requests carry no clientInfo after initialize. */
  userAgent?: string;
}

/** Clients that pass the model structuredContent instead of the text content (see toResult). */
export const DROPS_TEXT_WITH_STRUCTURED = /claude-code|claude code/i;

export const ICON_URL = 'https://raw.githubusercontent.com/nirholas/three-ws-3d-toolkit/main/assets/logo.png';
export const SITE_URL = 'https://github.com/nirholas/three-ws-3d-toolkit';
/** Keep text results within what every host shows the model (Grok truncates near 20 KB). */
const MAX_TEXT = 18_000;

const MODEL_DESC_LOCAL =
  'Model to use: a path relative to the workspace root (e.g. "public/models/robot.glb") or an https URL. Formats: .glb, .gltf (with its .bin/textures), .obj (+.mtl), .stl, .ply.';
const MODEL_DESC_REMOTE = 'https URL of the model. Formats: .glb, .gltf (with its .bin/textures beside it), .obj, .stl, .ply. This server is hosted, so local file paths are not accepted.';

const viewSchema = z.union([
  z.enum(['front', 'right', 'back', 'left', 'top', 'bottom', 'three-quarter', 'three-quarter-back']),
  z.object({ name: z.string().max(40).optional(), azimuth: z.number().describe('Degrees around the vertical axis; 0 looks at the front (+Z), 90 at the right side.'), elevation: z.number().min(-90).max(90).optional().describe('Degrees above the horizon.') }),
]);

const unitsSchema = z.enum(['m', 'cm', 'mm', 'in', 'ft']);

export function toResult(out: ToolOutput, publishBlob?: ServerOptions['publishBlob'], textInStructured = false): CallToolResult {
  const text = out.text.length > MAX_TEXT ? `${out.text.slice(0, MAX_TEXT)}\n… (truncated; the full data is in structuredContent)` : out.text;
  const content: CallToolResult['content'] = [{ type: 'text', text }];
  for (const img of out.images ?? []) content.push({ type: 'image', data: img.data.toString('base64'), mimeType: img.mimeType });
  const downloads: Array<{ name: string; url: string; bytes: number; expires: string }> = [];
  for (const b of out.blobs ?? []) {
    const d = publishBlob?.(b);
    if (d) {
      const minutes = Math.max(1, Math.round((d.expiresAt - Date.now()) / 60_000));
      downloads.push({ name: d.name, url: d.url, bytes: b.data.length, expires: new Date(d.expiresAt).toISOString() });
      content.push({
        type: 'text',
        text: `Download ${d.name} (${fmtFileSize(b.data.length)}): ${d.url}\nGive the user this link. It works for ${minutes} minutes; the server keeps no copy after that.`,
      });
    } else {
      content.push({ type: 'resource', resource: { uri: b.uri, mimeType: b.mimeType, blob: b.data.toString('base64') } });
    }
  }
  const result: CallToolResult = { content };
  // Claude Code (2.1.353) shows the model only structuredContent when a result has it and drops the
  // text, which carries the verdict, the fixes and notes such as the decoder line an optimized file
  // needs. For such clients the text goes into structuredContent too. Clients that read both (Grok)
  // would get it twice, so they don't.
  if (out.data || downloads.length) {
    result.structuredContent = { ...(textInStructured ? { summary: text } : {}), ...(out.data ?? {}), ...(downloads.length ? { downloads } : {}) };
  }
  return result;
}

function errorResult(e: unknown): CallToolResult {
  const msg = e instanceof ToolError ? e.message : `Unexpected error: ${(e as Error)?.message ?? String(e)}`;
  if (!(e instanceof ToolError)) process.stderr.write(`[3d-toolkit] ${(e as Error)?.stack ?? String(e)}\n`);
  return { isError: true, content: [{ type: 'text', text: msg }] };
}

/** Build an MCP server exposing every toolkit tool. One engine (browser) can be shared by many servers. */
export function createServer(config: ToolkitConfig, opts: ServerOptions = {}): { server: McpServer; close: () => Promise<void> } {
  // A root that is too broad (home, /) blocks file access but leaves URL-based tools working.
  const blockedOr = (root: string, problem: string | null) => (problem ? new BlockedWorkspace(root, problem) : new Workspace(root));
  let workspace: Workspace | null = config.root ? blockedOr(config.root, findRootProblem(config)) : null;
  // Without --root, prefer the client's workspace (MCP roots) over the directory the host happened
  // to start us in. Asked once (every concurrent call waits for the same answer); the first
  // file:// root wins.
  let rootsP: Promise<void> | null = null;
  const adoptClientRoot = () =>
    (rootsP ??= (async () => {
      if (config.mode !== 'local' || config.rootExplicit || opts.clientRoots === false) return;
      if (!server.server.getClientCapabilities()?.roots) return;
      try {
        const { roots } = await server.server.listRoots(undefined, { timeout: 5_000 });
        const first = roots.find((r) => r.uri.startsWith('file://'));
        if (!first) return;
        const dir = fs.realpathSync(fileURLToPath(first.uri));
        if (!fs.statSync(dir).isDirectory()) return;
        workspace = blockedOr(dir, isBroadRoot(dir) ? `The client's workspace root is ${dir}, which would let tools read anything under it. Open a project folder, or start the server with --root <project dir>.` : null);
        process.stderr.write(`[3d-toolkit] workspace from client roots: ${dir}\n`);
      } catch {
        /* client did not answer: keep the start directory */
      }
    })());
  let engineP: Promise<RenderEngine> | null = opts.engine ? Promise.resolve(opts.engine) : null;
  let warmed = false;
  // Chromium (up to several hundred MB) starts only for tools that render. A tool that renders
  // starts it in the background while the model loads, unless the workspace is refused anyway.
  const getEnv = async (signal?: AbortSignal, willRender = false): Promise<ToolEnv> => {
    engineP ??= import('./render/engine.js').then((m) => new m.RenderEngine(config));
    const engine = await engineP;
    await adoptClientRoot();
    if (willRender && !warmed && !(workspace instanceof BlockedWorkspace)) {
      warmed = true;
      void import('./render/session.js')
        .then((m) => m.prewarm(engine, config.limits.requestTimeoutMs))
        .catch(() => {});
    }
    return { config, workspace, engine, resolve: opts.resolve, signal };
  };
  const close = async () => {
    if (!opts.engine && engineP) await (await engineP).close();
  };
  const remote = config.mode === 'remote';
  const MODEL = remote ? MODEL_DESC_REMOTE : MODEL_DESC_LOCAL;
  const L = config.limits;

  const server = new McpServer(
    { name: 'three-ws-3d-toolkit', title: 'three.ws 3D Toolkit', version: VERSION, websiteUrl: SITE_URL, icons: [{ src: ICON_URL, mimeType: 'image/png', sizes: ['512x512'] }] },
    {
      instructions:
        'Tools that let you see and fix web 3D. Start with inspect_model (facts) or render_model (pictures) for any .glb/.gltf/.obj/.stl/.ply. ' +
        'For a blank or black three.js / React Three Fiber page, call screenshot_scene with probe: true on the dev server URL. ' +
        'Before shipping a model, run validate_model and check_budget, then optimize_model (it proves the result looks the same). ' +
        'generate_embed writes framed, working code for three.js, React Three Fiber or <model-viewer>.' +
        (remote ? ' This is the hosted server: pass https URLs, not file paths.' : ''),
    },
  );

  type Extra = { signal?: AbortSignal; _meta?: { progressToken?: string | number }; sendNotification: (n: { method: 'notifications/progress'; params: { progressToken: string | number; progress: number; message?: string } }) => Promise<void> };
  const run =
    <A>(fn: (a: A, signal: AbortSignal) => Promise<ToolOutput>) =>
    async (a: A, extra?: unknown): Promise<CallToolResult> => {
      let timer: NodeJS.Timeout | undefined;
      // One abort signal per call: the timeout, a client cancellation, or (HTTP) the request
      // ending all stop the work itself, not just the wait for it.
      const ac = new AbortController();
      const exSignal = (extra as Extra | undefined)?.signal;
      for (const sig of [exSignal, opts.signal]) {
        if (!sig) continue;
        if (sig.aborted) ac.abort();
        else sig.addEventListener('abort', () => ac.abort(), { once: true });
      }
      // Heartbeat: clients that reset their timeout on progress keep waiting during long renders.
      const ex = extra as Extra | undefined;
      const token = ex?._meta?.progressToken;
      let beat = 0;
      const heartbeat =
        token !== undefined && ex
          ? setInterval(() => {
              void ex.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: ++beat, message: 'working' } }).catch(() => {});
            }, 5_000)
          : undefined;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            ac.abort();
            reject(new ToolError(`The tool call took longer than ${Math.round(L.requestTimeoutMs / 1000)} s and was stopped.`, 'timeout'));
          }, L.requestTimeoutMs + 5_000);
          ac.signal.addEventListener('abort', () => reject(new ToolError('The tool call was cancelled.', 'cancelled')), { once: true });
        });
        const work = fn(a, ac.signal);
        opts.trackWork?.(work.catch(() => {}));
        const client = `${server.server.getClientVersion()?.name ?? ''} ${opts.userAgent ?? ''}`;
        return toResult(await Promise.race([work, timeout]), opts.publishBlob, DROPS_TEXT_WITH_STRUCTURED.test(client));
      } catch (e) {
        return errorResult(e);
      } finally {
        clearTimeout(timer);
        ac.abort();
        if (heartbeat) clearInterval(heartbeat);
      }
    };

  const ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

  server.registerTool(
    'inspect_model',
    {
      title: 'Inspect a 3D model',
      description:
        'Read a 3D model and report the facts an agent needs before touching it: scene graph tree, counts (nodes, meshes, primitives, triangles, vertices), draw-call estimate, materials (PBR factors, alpha mode, double-sided), textures (resolution, format, file size, estimated GPU memory, which material slot uses them), animations (names, durations, channels), skins and joint counts, morph targets, bounds, likely units and up axis (warns when a model is tiny, huge or Z-up), extensions used/required (flags ones three.js cannot load), missing files, and mesh topology (open and non-manifold edges). No rendering; fast.',
      inputSchema: {
        model: z.string().min(1).describe(MODEL),
        source_units: unitsSchema.optional().describe('OBJ/STL/PLY only: units the file is in (STL from CAD is usually "mm"). glTF is always meters.'),
        source_up: z.enum(['y', 'z']).optional().describe('OBJ/STL/PLY only: up axis of the file ("z" for most CAD/3D-printing exports).'),
        tree_limit: z.number().int().min(0).max(2000).optional().describe('Max scene graph lines (default 120).'),
      },
      annotations: { title: 'Inspect a 3D model', ...ro },
    },
    run(async (a, signal) => {
      const env = await getEnv(signal);
      const [{ loadModel }, { openSource }, { analyze, summarize }] = await Promise.all([import('./io/model.js'), import('./io/source.js'), import('./tools/analyze.js')]);
      const model = await loadModel(await openSource(a.model, env), L, { sourceUnits: a.source_units, sourceUp: a.source_up });
      const r = analyze(model, { treeLimit: a.tree_limit ?? 120 });
      const detail = {
        ...r,
        meshes: r.meshes.slice(0, 50),
        materials: r.materials.slice(0, 50),
        textures: r.textures.slice(0, 50),
        notes: r.notes.slice(0, 50),
      };
      return {
        text: `${summarize(r)}\n\nScene graph:\n${r.sceneGraph.join('\n')}\n\nDetails (JSON):\n${JSON.stringify({ materials: detail.materials, textures: detail.textures, meshes: detail.meshes, animations: r.animations }, null, 1)}`,
        data: detail as unknown as Record<string, unknown>,
      };
    }),
  );

  server.registerTool(
    'validate_model',
    {
      title: 'Validate glTF with the Khronos validator',
      description:
        'Run the official Khronos glTF-Validator on a .glb or .gltf (external .bin and textures are loaded too). Returns VALID/INVALID, issues grouped by severity (error, warning, info, hint) with counts and JSON pointers, and a plain-language fix for common codes. Use before shipping, and when a model fails to load or renders wrong.',
      inputSchema: {
        model: z.string().min(1).describe(MODEL),
        max_issues: z.number().int().min(1).max(5000).optional().describe('Stop after this many issues (default 500).'),
      },
      annotations: { title: 'Validate glTF', ...ro },
    },
    run(async (a, signal) => {
      const env = await getEnv(signal);
      const [{ openSource }, { validateSource, summarizeValidation }] = await Promise.all([import('./io/source.js'), import('./tools/validate.js')]);
      const src = await openSource(a.model, env);
      const r = await validateSource(src, { maxIssues: a.max_issues });
      return { text: summarizeValidation(r, src.display), data: r as unknown as Record<string, unknown> };
    }),
  );

  server.registerTool(
    'check_budget',
    {
      title: 'Check a model against a performance budget',
      description: `Compare a model with a named platform budget and list exactly what is over (triangles, file size, draw calls, materials, texture size, texture GPU memory, joints, animation length, and platform-specific rules such as Scene Viewer's ban on morph targets and vertex colors). Budgets: ${Object.values(BUDGETS)
        .map((b) => `${b.name} (${b.title})`)
        .join('; ')}. Each budget cites its source.`,
      inputSchema: {
        model: z.string().min(1).describe(MODEL),
        budget: z.enum(Object.keys(BUDGETS) as [BudgetName, ...BudgetName[]]).describe('Which platform budget to check against.'),
      },
      annotations: { title: 'Check budget', ...ro },
    },
    run(async (a, signal) => {
      const env = await getEnv(signal);
      const [{ loadModel }, { openSource }, { analyze }, { checkBudget, summarizeBudget }] = await Promise.all([import('./io/model.js'), import('./io/source.js'), import('./tools/analyze.js'), import('./tools/budget.js')]);
      const model = await loadModel(await openSource(a.model, env), L);
      const r = checkBudget(analyze(model, { treeLimit: 0, topologyMaxTriangles: 0 }), a.budget);
      return { text: summarizeBudget(r, model.source.display), data: { pass: r.pass, budget: r.budget.name, over: r.over, ok: r.ok } };
    }),
  );

  server.registerTool(
    'render_model',
    {
      title: 'Render a 3D model to images',
      description:
        'Render a model with three.js in headless Chromium and return images you can look at: a labelled contact sheet of 6 views by default (front, right, back, left, top, three-quarter), auto-framed to the bounds, under neutral studio lighting with an environment map. Modes: shaded (what users see), wireframe (topology density), normals (flipped or broken normals show as wrong colors), uv (checker texture; reveals missing or stretched UVs). Optional turntable animation (WebP or GIF). Use it to check what a model looks like, whether it is upright, and whether textures load. Rendering is CPU-only, so keep sizes small (default 400 px per view).',
      inputSchema: {
        model: z.string().min(1).describe(MODEL),
        views: z.array(viewSchema).max(L.maxViews).optional().describe('Views to render (default: the six standard views).'),
        size: z.number().int().min(64).max(L.maxRenderSize).optional().describe('Pixels per view, square (default 400).'),
        mode: z.enum(['shaded', 'wireframe', 'normals', 'uv']).optional().describe('Default shaded.'),
        background: z.string().optional().describe('"#rrggbb" or "transparent" (default #dfe2e6).'),
        animation: z.object({ name: z.string().optional(), index: z.number().int().min(0).optional(), time: z.number().min(0).optional() }).optional().describe('Pose the model at this animation and time (seconds). Default: bind pose.'),
        turntable: z
          .object({
            frames: z.number().int().min(4).max(L.maxTurntableFrames).optional(),
            size: z.number().int().min(64).max(L.maxRenderSize).optional(),
            elevation: z.number().min(-89).max(89).optional(),
            fps: z.number().min(1).max(30).optional(),
            format: z.enum(['webp', 'gif']).optional(),
          })
          .optional()
          .describe('Also return a turntable animation (default 24 frames, 320 px, WebP).'),
        source_units: unitsSchema.optional().describe('OBJ/STL/PLY only: units of the file.'),
        source_up: z.enum(['y', 'z']).optional().describe('OBJ/STL/PLY only: up axis of the file.'),
        ...(remote
          ? {}
          : {
              save_to: z.string().optional().describe('Also save the contact sheet at this workspace path ending in .png (and the turntable next to it).'),
              overwrite: z.boolean().optional().describe('Allow save_to to replace existing files (default false).'),
            }),
      },
      annotations: { title: 'Render a 3D model', ...ro, idempotentHint: true, readOnlyHint: remote },
    },
    run(async (a, signal) => (await import('./tools/render.js')).renderModelTool(await getEnv(signal, true), a)),
  );

  server.registerTool(
    'compare_models',
    {
      title: 'Compare two 3D models',
      description:
        'Render two models side by side from the same cameras, with a red difference image and an SSIM similarity score per view, plus a table of how their stats differ (file size, triangles, draw calls, materials, textures, GPU memory, bounds, extensions). Use it to check a re-export, a LOD, or someone else\'s optimization.',
      inputSchema: {
        a: z.string().min(1).describe(`First model. ${MODEL}`),
        b: z.string().min(1).describe('Second model, same rules as a.'),
        views: z.array(viewSchema).max(L.maxViews).optional().describe('Default: front, right, top, three-quarter.'),
        size: z.number().int().min(64).max(L.maxRenderSize).optional().describe('Pixels per view (default 320).'),
        mode: z.enum(['shaded', 'wireframe', 'normals', 'uv']).optional(),
        background: z.string().optional(),
        framing: z.enum(['shared', 'each']).optional().describe('shared (default): one camera framed to both, so size differences show and SSIM is computed. each: each model framed to itself.'),
      },
      annotations: { title: 'Compare two models', ...ro },
    },
    run(async (a, signal) => (await import('./tools/compare.js')).compareModelsTool(await getEnv(signal, true), a)),
  );

  server.registerTool(
    'optimize_model',
    {
      title: 'Optimize a model for the web, with visual proof',
      description:
        'Shrink a glTF/GLB with glTF-Transform and prove nothing visible broke. Presets: web (dedupe, prune, weld, meshopt geometry compression, WebP textures resized to max 2048), mobile (also simplifies geometry and resizes textures to 1024), ar (keeps PNG/JPEG and uncompressed geometry for Scene Viewer/Quick Look; simplifies to 100k triangles and 2048 textures), custom (choose each step). Always writes a new file (never the input unless overwrite is set). Then renders before and after from the same cameras and returns an SSIM score per view plus a side-by-side image with a difference column. If any view falls below min_ssim the result is rejected (or kept with a warning when on_regression is "warn"). Reports file size, triangles and texture GPU memory before and after.',
      inputSchema: {
        model: z.string().min(1).describe(MODEL),
        preset: z.enum(['web', 'mobile', 'ar', 'custom']).optional().describe('Default web.'),
        ...(remote ? {} : { output: z.string().optional().describe('Workspace path for the result (default: <name>.<preset>.glb next to the input).'), overwrite: z.boolean().optional().describe('Allow replacing an existing output file, including the input itself.') }),
        custom: z
          .object({
            dedup: z.boolean().optional(),
            prune: z.boolean().optional(),
            weld: z.boolean().optional(),
            join: z.boolean().optional().describe('Merge meshes that share a material (fewer draw calls).'),
            instance: z.boolean().optional().describe('Use GPU instancing for repeated meshes.'),
            simplify_ratio: z.number().min(0.01).max(1).optional().describe('Target fraction of triangles to keep (meshoptimizer).'),
            simplify_error: z.number().min(0.0001).max(0.5).optional().describe('Max simplification error as a fraction of the model size (default 0.001).'),
            compression: z.enum(['none', 'meshopt', 'draco', 'quantize']).optional(),
            texture_format: z.enum(['keep', 'webp', 'jpeg', 'png', 'avif']).optional(),
            texture_max_size: z.number().int().min(16).max(8192).optional(),
            texture_quality: z.number().int().min(1).max(100).optional(),
          })
          .optional()
          .describe('Steps for preset "custom" (also overrides individual settings of other presets).'),
        min_ssim: z.number().min(0).max(1).optional().describe('Lowest acceptable SSIM per view (default 0.97 for web/ar, 0.93 for mobile).'),
        on_regression: z.enum(['refuse', 'warn']).optional().describe('What to do when a view is below min_ssim (default refuse: delete the output and report).'),
        size: z.number().int().min(64).max(L.maxRenderSize).optional().describe('Render size per view for the proof (default 320).'),
      },
      annotations: { title: 'Optimize a model', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    run(async (a, signal) => (await import('./tools/optimize.js')).optimizeModelTool(await getEnv(signal, true), a)),
  );

  server.registerTool(
    'convert_model',
    {
      title: 'Convert between 3D formats',
      description:
        'Convert OBJ (+MTL and textures), STL or PLY to GLB, pack a multi-file .gltf into one GLB, or unpack a GLB into .gltf + .bin + texture files. Can fix units (e.g. STL in millimeters to glTF meters) and Z-up to Y-up while converting. FBX, USD/USDZ, DAE and .blend are out of scope; the error explains how to convert them.',
      inputSchema: {
        model: z.string().min(1).describe(MODEL),
        to: z.enum(['glb', 'gltf']).describe('glb: one self-contained file. gltf: .gltf JSON plus separate .bin and textures (local mode only).'),
        ...(remote ? {} : { output: z.string().optional().describe('Workspace path for the result (default: next to the input).'), overwrite: z.boolean().optional() }),
        source_units: unitsSchema.optional().describe('OBJ/STL/PLY: units of the source file; the output is in meters.'),
        source_up: z.enum(['y', 'z']).optional().describe('OBJ/STL/PLY: up axis of the source; the output is Y-up.'),
      },
      annotations: { title: 'Convert a model', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    run(async (a, signal) => (await import('./tools/convert.js')).convertModelTool(await getEnv(signal), a)),
  );

  const screenshotEnabled = !remote || config.allowHosts.length > 0;
  if (screenshotEnabled) {
    server.registerTool(
      'screenshot_scene',
      {
        title: 'Screenshot a running 3D page and explain a blank canvas',
        description:
          `Open a running web page (your dev server, e.g. http://localhost:5173) in headless Chromium, wait for the WebGL canvas and for its models and textures to finish loading, and return a screenshot of it plus everything needed to debug it: console errors and warnings, page errors, WebGL errors and lost contexts, failed asset requests (404s, CORS, HTML served where a .glb/.wasm/texture was expected), and three.js renderer.info (draw calls, triangles, geometries, textures, programs) when the page uses three.js or React Three Fiber. With probe: true it also runs fixed checks that explain a blank or black canvas: zero-size canvas, nothing rendered, camera inside an object, objects outside the near/far planes or the view, lit materials with no lights or environment, textures that never loaded, color-space mistakes, uniform-color output. Babylon.js pages are captured, with basic scene stats. ` +
          (remote ? `Only these hosts are allowed: ${config.allowHosts.join(', ')}.` : `Only localhost/127.0.0.1 URLs are opened unless the server was started with --allow-host.${config.allowHosts.length ? ` Also allowed: ${config.allowHosts.join(', ')}.` : ''}`),
        inputSchema: {
          url: z.string().url().describe('Page to open, e.g. http://localhost:5173/'),
          probe: z.boolean().optional().describe('Run the blank-canvas checks (default true).'),
          selector: z.string().max(200).optional().describe('CSS selector of the canvas to capture (default: the largest visible canvas).'),
          wait_ms: z.number().int().min(0).max(30000).optional().describe('Extra time to wait after the page has settled (default 500).'),
          max_load_ms: z
            .number()
            .int()
            .min(0)
            .max(60000)
            .optional()
            .describe('How long to wait for models, textures and three.js loaders to finish before capturing (default 20000). The capture happens as soon as the page settles; if it is still loading at this limit, the result says so (still_loading). Long-lived non-asset requests (long-poll, streams) are not waited for. Capped so the whole call fits the server time limit.'),
          viewport: z.object({ width: z.number().int().min(200).max(2560), height: z.number().int().min(200).max(1600) }).optional().describe('Browser viewport (default 1280x800).'),
        },
        annotations: { title: 'Screenshot a 3D page', ...ro, idempotentHint: false },
      },
      run(async (a, signal) => (await import('./tools/screenshot.js')).screenshotSceneTool(await getEnv(signal), a)),
    );
  }

  if (!remote) {
    server.registerTool(
      'audit_models',
      {
        title: 'Audit every model in a folder',
        description:
          'Scan a workspace folder (recursively; node_modules, .git, dist and build are skipped) for .glb/.gltf/.obj/.stl/.ply files and, for each one, run the Khronos validator, the inspection checks and a budget check. Returns one table row per model with size, triangles, texture GPU memory, validator counts and stable issue codes (VALIDATION_ERRORS, GLTF:<code>, OVER_BUDGET:<metric>, SCALE_HUGE, SCALE_TINY, Z_UP, MISSING_FILE, REQUIRED_EXT_UNSUPPORTED, NON_MANIFOLD, DUPLICATE_FACES, UNREADABLE) so it works in CI. No rendering.',
        inputSchema: {
          folder: z.string().optional().describe('Workspace folder to scan (default: the whole workspace).'),
          budget: z.enum(Object.keys(BUDGETS) as [BudgetName, ...BudgetName[]]).optional().describe('Budget to check each model against (default desktop-web).'),
          validate: z.boolean().optional().describe('Run the Khronos validator on glTF files (default true).'),
          max_files: z.number().int().min(1).max(1000).optional().describe('Stop after this many files (default 200).'),
        },
        annotations: { title: 'Audit models', ...ro },
      },
      run(async (a, signal) => (await import('./tools/audit.js')).auditModelsTool(await getEnv(signal), a)),
    );
  }

  server.registerTool(
    'generate_embed',
    {
      title: 'Generate embed code for a model',
      description:
        'Write correct, copy-paste code that shows a model on a web page: vanilla three.js (ES module + import map, or bundler imports), React Three Fiber with drei, or <model-viewer>. The camera is framed from the model\'s real bounds, lighting is a neutral studio environment, the loader includes Draco/meshopt/KTX2 decoders only when the model needs them, an AnimationMixer plays clips when the model has them, and attribution from the asset\'s copyright is included. Pass where the model will be served (model_url) so paths are right.',
      inputSchema: {
        model: z.string().min(1).describe(MODEL),
        target: z.enum(['three', 'r3f', 'model-viewer']).describe('three: vanilla three.js. r3f: React Three Fiber + drei. model-viewer: Google\'s <model-viewer> web component (also gives AR on phones).'),
        model_url: z.string().max(500).optional().describe('URL the page will load the model from, e.g. "/models/robot.glb" (default: /<file name>).'),
        style: z.enum(['html', 'module']).optional().describe('three only: "html" = full standalone HTML with an import map (default); "module" = an ES module for a bundler (Vite, webpack).'),
        animation: z.string().optional().describe('Clip to play (default: the first clip, if any).'),
        auto_rotate: z.boolean().optional(),
        background: z.string().optional().describe('"#rrggbb" or "transparent" (default transparent).'),
      },
      annotations: { title: 'Generate embed code', ...ro },
    },
    run(async (a, signal) => (await import('./tools/embed.js')).generateEmbedTool(await getEnv(signal), a)),
  );

  return { server, close };
}
