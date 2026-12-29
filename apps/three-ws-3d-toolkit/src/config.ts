import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

/** Hard limits applied to every request. All sizes are in bytes. */
export interface Limits {
  /** Largest single input file or download. */
  maxInputBytes: number;
  /** Largest sum of all files a model pulls in (main file + buffers + images). */
  maxTotalBytes: number;
  /** Most external resources (buffers + images) one model may reference. */
  maxResources: number;
  /** Largest decoded geometry/animation payload declared by accessors (guards Draco/meshopt bombs). */
  maxDecodedBytes: number;
  /** Largest single texture, in pixels (width * height). */
  maxTexturePixels: number;
  /** Largest sum of texture pixels across a model. */
  maxTotalTexturePixels: number;
  /** Largest count of any glTF object array (nodes, meshes, accessors, ...). */
  maxObjects: number;
  /** Wall-clock budget for one tool call. */
  requestTimeoutMs: number;
  /** Budget for one network fetch (connect + transfer). */
  fetchTimeoutMs: number;
  maxRedirects: number;
  /** Largest render width or height. */
  maxRenderSize: number;
  maxViews: number;
  maxTurntableFrames: number;
}

export interface ToolkitConfig {
  /** local: stdio or HTTP on a developer machine, with a workspace on disk. remote: hosted, URLs only. */
  mode: 'local' | 'remote';
  /** Workspace root (real path). Null in remote mode. */
  root: string | null;
  /** True when the root was chosen explicitly (--root / THREE_WS_3D_ROOT), not taken from the cwd. */
  rootExplicit: boolean;
  /** Extra hosts screenshot_scene may open, beyond localhost. Exact host names or "*.example.com". */
  allowHosts: string[];
  limits: Limits;
  /** Optional Chromium/Chrome executable; otherwise the Playwright-managed browser is used. */
  chromiumPath?: string;
  /** How many pages may render at once. */
  renderConcurrency: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxInputBytes: 200 * 1024 * 1024,
  maxTotalBytes: 400 * 1024 * 1024,
  maxResources: 512,
  maxDecodedBytes: 1024 * 1024 * 1024,
  maxTexturePixels: 16384 * 16384,
  maxTotalTexturePixels: 1024 * 1024 * 1024,
  maxObjects: 200_000,
  requestTimeoutMs: 180_000,
  fetchTimeoutMs: 60_000,
  maxRedirects: 5,
  maxRenderSize: 2048,
  maxViews: 12,
  maxTurntableFrames: 72,
};

export const REMOTE_LIMITS: Limits = {
  ...DEFAULT_LIMITS,
  maxInputBytes: 100 * 1024 * 1024,
  maxTotalBytes: 150 * 1024 * 1024,
  maxDecodedBytes: 512 * 1024 * 1024,
  maxTotalTexturePixels: 256 * 1024 * 1024,
  requestTimeoutMs: 120_000,
  fetchTimeoutMs: 30_000,
  maxRenderSize: 1024,
  maxViews: 8,
  maxTurntableFrames: 36,
};

export function makeConfig(opts: Partial<Omit<ToolkitConfig, 'limits' | 'rootExplicit'>> & { limits?: Partial<Limits> } = {}): ToolkitConfig {
  const mode = opts.mode ?? 'local';
  const base = mode === 'remote' ? REMOTE_LIMITS : DEFAULT_LIMITS;
  let root: string | null = null;
  if (mode === 'local') {
    const r = opts.root ?? process.cwd();
    root = fs.realpathSync(path.resolve(r));
    if (!fs.statSync(root).isDirectory()) throw new Error(`Workspace root is not a directory: ${r}`);
  }
  return {
    mode,
    root,
    rootExplicit: opts.root !== undefined,
    allowHosts: (opts.allowHosts ?? []).map((h) => h.trim().toLowerCase()).filter(Boolean),
    limits: { ...base, ...(opts.limits ?? {}) },
    chromiumPath: opts.chromiumPath,
    renderConcurrency: Math.max(1, opts.renderConcurrency ?? (mode === 'remote' ? 2 : 1)),
  };
}

/**
 * A workspace root that would expose far more than a project: the filesystem root or the home
 * directory, picked up implicitly because the host started the server there.
 */
export function rootProblem(config: ToolkitConfig): string | null {
  if (config.mode !== 'local' || !config.root || config.rootExplicit) return null;
  if (isBroadRoot(config.root)) {
    return `The server was started in ${config.root}, which would let tools read anything under it. Start it from your project folder, or pass --root <project dir> (or set THREE_WS_3D_ROOT).`;
  }
  return null;
}

/** The filesystem root, the home directory, or a parent of it (e.g. /home, /Users). */
export function isBroadRoot(dir: string): boolean {
  let home = '';
  try {
    home = fs.realpathSync(os.homedir());
  } catch {
    /* no home */
  }
  return dir === path.parse(dir).root || (!!home && (dir === home || home.startsWith(dir + path.sep)));
}

/** Number of bytes as a short human string, e.g. "48.2 MB". */
export function fmtBytes(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

/**
 * A file size with the exact byte count, e.g. "23.1 MB (24,229,904 bytes)". MB here are 1024 x 1024
 * bytes while file managers and `ls -h` may round differently, so the exact count settles it.
 */
export function fmtFileSize(n: number): string {
  if (!Number.isFinite(n) || n < 1024) return fmtBytes(n);
  return `${fmtBytes(n)} (${n.toLocaleString('en-US')} bytes)`;
}

export class ToolError extends Error {
  constructor(message: string, readonly code = 'tool_error') {
    super(message);
    this.name = 'ToolError';
  }
}
