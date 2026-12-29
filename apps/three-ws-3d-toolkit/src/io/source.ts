import path from 'node:path';
import { ToolError, type ToolkitConfig } from '../config.js';
import { Workspace } from '../security/paths.js';
import { guardedFetch, parseFetchUrl, type ResolveFn } from '../security/ssrf.js';

/** Per-request state shared by every tool. */
export interface ToolContext {
  config: ToolkitConfig;
  workspace: Workspace | null;
  /** Test hook for DNS. */
  resolve?: ResolveFn;
  signal?: AbortSignal;
}

export type ModelFormat = 'glb' | 'gltf' | 'obj' | 'stl' | 'ply';

export const SUPPORTED_FORMATS: ModelFormat[] = ['glb', 'gltf', 'obj', 'stl', 'ply'];

const UNSUPPORTED: Record<string, string> = {
  fbx:
    'FBX is not supported. The FBX format is proprietary and undocumented; the only permissively licensed JavaScript reader (three.js FBXLoader) handles FBX 7.x only and has known gaps in materials, pivots and skinning, so results would not be reliable. Convert to glTF first, for example with Blender (File > Export > glTF 2.0) or the Autodesk FBX to glTF converter, then pass the .glb here.',
  usdz:
    'USDZ input is not supported. For AR Quick Look, keep a GLB as the source and let <model-viewer> generate USDZ on the fly (ios-src is optional), or export USDZ from Blender or Reality Converter.',
  usd: 'USD input is not supported. Export glTF 2.0 from your DCC tool and pass the .glb here.',
  usda: 'USD input is not supported. Export glTF 2.0 from your DCC tool and pass the .glb here.',
  usdc: 'USD input is not supported. Export glTF 2.0 from your DCC tool and pass the .glb here.',
  dae: 'COLLADA (.dae) is not supported. Export glTF 2.0 from your DCC tool (Blender imports .dae) and pass the .glb here.',
  blend: '.blend files are not supported. In Blender use File > Export > glTF 2.0 (.glb).',
  '3ds': '.3ds is not supported. Convert to glTF 2.0 first.',
  max: '.max is not supported. Export glTF 2.0 from 3ds Max (Babylon or Max2Babylon exporter, or the built-in glTF exporter in 2023+).',
  ma: 'Maya scenes are not supported. Export glTF 2.0 (Maya2glTF or Babylon exporter).',
  mb: 'Maya scenes are not supported. Export glTF 2.0 (Maya2glTF or Babylon exporter).',
  c4d: 'Cinema 4D files are not supported. Export glTF 2.0 from Cinema 4D.',
  vrm: 'VRM is glTF-based but uses its own extensions; rename to .glb to treat it as plain glTF (VRM-specific data is ignored).',
};

/** Tracks the total bytes and count of everything a single model pulls in. */
export class Budget {
  /** Every byte read, for the limit. */
  bytes = 0;
  /** Bytes of distinct files (main file + external resources), for reporting. Embedded data: URIs are already inside the main file. */
  fileBytes = 0;
  count = 0;
  constructor(
    readonly maxBytes: number,
    readonly maxCount: number,
  ) {}
  add(n: number, what: string, embedded = false): void {
    this.bytes += n;
    if (!embedded) this.fileBytes += n;
    this.count += 1;
    if (this.bytes > this.maxBytes) {
      throw new ToolError(`Model and its resources exceed the ${this.maxBytes}-byte total limit (at ${what}).`, 'too_large');
    }
    if (this.count > this.maxCount + 1) {
      throw new ToolError(`Model references more than ${this.maxCount} external resources.`, 'too_many_resources');
    }
  }
}

export interface ModelSource {
  input: string;
  name: string;
  format: ModelFormat;
  bytes: Uint8Array;
  /** Workspace-relative path or URL, for messages. */
  display: string;
  kind: 'file' | 'url';
  absPath?: string;
  url?: string;
  budget: Budget;
  /** The tool call's abort signal, if any: stops downloads and decoding when the call ends. */
  signal?: AbortSignal;
  /** Read a resource referenced by this model (glTF buffer/image URI, OBJ mtllib/map). */
  resolveUri(uri: string): Promise<Uint8Array>;
}

export function isUrl(input: string): boolean {
  return /^https?:\/\//i.test(input.trim());
}

function sniffFormat(bytes: Uint8Array): ModelFormat | 'fbx' | null {
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 512))).toString('latin1');
  if (head.startsWith('glTF')) return 'glb';
  if (head.startsWith('Kaydara FBX Binary')) return 'fbx';
  if (head.startsWith('ply')) return 'ply';
  const trimmed = head.trimStart();
  if (trimmed.startsWith('{') && /"asset"\s*:/.test(Buffer.from(bytes.subarray(0, Math.min(bytes.length, 65536))).toString('utf8'))) return 'gltf';
  if (/^solid\s/.test(trimmed) && /facet\s+normal/.test(head)) return 'stl';
  // Binary STL: 80-byte header + uint32 triangle count, 50 bytes per triangle.
  if (bytes.length >= 84) {
    const n = new DataView(bytes.buffer, bytes.byteOffset + 80, 4).getUint32(0, true);
    if (84 + n * 50 === bytes.length) return 'stl';
  }
  if (/^(#.*\n|\s)*(v|vn|vt|o|g|mtllib|f)\s/m.test(head)) return 'obj';
  return null;
}

function formatFromName(name: string): string {
  return path.extname(name).slice(1).toLowerCase();
}

/** A file name from a URL path segment: decoded when valid, no separators, never empty. */
export function safeName(segment: string): string {
  let n = segment;
  try {
    n = decodeURIComponent(segment);
  } catch {
    /* malformed % escape: keep it as is */
  }
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  n = n.replace(/[\\/\u0000-\u001f]+/g, '_').replace(/^\.+/, '');
  return n || 'model';
}

export function decodeDataUri(uri: string, maxBytes: number): Uint8Array {
  const comma = uri.indexOf(',');
  if (!uri.startsWith('data:') || comma < 0) throw new ToolError('Malformed data: URI.', 'bad_uri');
  const meta = uri.slice(5, comma);
  const payload = uri.slice(comma + 1);
  const isB64 = /;base64$/i.test(meta);
  const estimate = isB64 ? Math.floor((payload.length * 3) / 4) : payload.length;
  if (estimate > maxBytes) throw new ToolError(`data: URI decodes to about ${estimate} bytes, over the ${maxBytes}-byte limit.`, 'too_large');
  const buf = isB64 ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'latin1');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
}

/** The raw-file URL for a GitHub page URL (github.com/o/r/blob/ref/path), else null. */
export function githubRawUrl(u: string | undefined): string | null {
  if (!u) return null;
  const m = /^https:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i.exec(u.split(/[?#]/)[0]);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : null;
}

/** Throw a clear error for the common things people pass in place of a model: web pages and ZIPs. */
function notAModel(bytes: Uint8Array, display: string, url?: string): void {
  const head = Buffer.from(bytes.subarray(0, 256)).toString('utf8');
  if (/^\s*<(!doctype|html|head|body)/i.test(head)) {
    const raw = githubRawUrl(display) ?? githubRawUrl(url);
    throw new ToolError(
      raw
        ? `${display} is a GitHub web page, not the model file. Use the raw file URL instead: ${raw}`
        : `${display} is HTML, not a model. A dev server or CDN probably returned an error or index.html page in place of the file (wrong path, or SPA fallback). For a file on GitHub, use its raw URL (raw.githubusercontent.com/...), not the github.com/.../blob/... page.`,
      'not_a_model',
    );
  }
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05) && (bytes[3] === 0x04 || bytes[3] === 0x06)) {
    throw new ToolError(
      `${display} is a ZIP archive, not a model (whatever its file extension says). Unzip it and pass the .glb or .gltf inside (downloads from Sketchfab and similar sites usually come zipped).`,
      'not_a_model',
    );
  }
}

/**
 * Open a model from a workspace path or an https URL. In remote mode only URLs are accepted.
 */
export async function openSource(input: string, ctx: ToolContext): Promise<ModelSource> {
  const { config } = ctx;
  const L = config.limits;
  const budget = new Budget(L.maxTotalBytes, L.maxResources);
  const raw = String(input ?? '').trim();
  if (!raw) throw new ToolError('No model given. Pass a workspace path or an https URL.', 'bad_input');

  let bytes: Uint8Array;
  let name: string;
  let display: string;
  let kind: 'file' | 'url';
  let absPath: string | undefined;
  let url: string | undefined;

  if (isUrl(raw)) {
    parseFetchUrl(raw);
    const res = await guardedFetch(raw, {
      maxBytes: L.maxInputBytes,
      timeoutMs: L.fetchTimeoutMs,
      maxRedirects: L.maxRedirects,
      resolve: ctx.resolve,
      signal: ctx.signal,
    });
    bytes = res.bytes;
    url = res.url;
    name = safeName(path.posix.basename(new URL(res.url).pathname));
    display = raw;
    kind = 'url';
  } else {
    if (config.mode === 'remote' || !ctx.workspace) {
      throw new ToolError('This server is running in remote mode: pass an https URL to the model, not a file path.', 'remote_urls_only');
    }
    const r = await ctx.workspace.readFile(raw, L.maxInputBytes);
    bytes = r.bytes;
    absPath = r.abs;
    name = path.basename(r.abs);
    display = ctx.workspace.rel(r.abs);
    kind = 'file';
  }
  budget.add(bytes.length, display);

  const byName = formatFromName(name);
  if (UNSUPPORTED[byName]) throw new ToolError(UNSUPPORTED[byName], 'unsupported_format');
  const sniffed = sniffFormat(bytes);
  // Only content no model format claims (OBJ sniffing is loose, so it is checked too).
  if (!sniffed || sniffed === 'obj') notAModel(bytes, display, url);
  if (sniffed === 'fbx') throw new ToolError(UNSUPPORTED.fbx, 'unsupported_format');
  let format: ModelFormat | null = (SUPPORTED_FORMATS as string[]).includes(byName) ? (byName as ModelFormat) : null;
  // Trust content over a misleading extension for the binary container types.
  if (sniffed === 'glb' && format !== 'glb') format = 'glb';
  if (format === 'glb' && sniffed !== 'glb') {
    if (sniffed === 'gltf') format = 'gltf';
    else {
      notAModel(bytes, display, url);
      throw new ToolError(`${display} does not start with the GLB magic bytes "glTF"; the file is corrupt or not a GLB.`, 'not_a_model');
    }
  }
  if (!format) format = sniffed as ModelFormat | null;
  if (!format) {
    throw new ToolError(
      `Could not tell what kind of model ${display} is. Supported: ${SUPPORTED_FORMATS.join(', ')}.`,
      'unsupported_format',
    );
  }

  const cache = new Map<string, Promise<Uint8Array>>();
  const resolveUri = (uri: string): Promise<Uint8Array> => {
    let p = cache.get(uri);
    if (!p) {
      p = resolveUncached(uri);
      cache.set(uri, p);
      p.catch(() => cache.delete(uri));
    }
    return p;
  };
  const resolveUncached = async (uri: string): Promise<Uint8Array> => {
    if (uri.startsWith('data:')) {
      const out = decodeDataUri(uri, L.maxInputBytes);
      budget.add(out.length, 'data: URI', true);
      return out;
    }
    const scheme = uri.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
    let out: Uint8Array;
    if (scheme && scheme !== 'https' && !(scheme === 'http' && kind === 'url')) {
      throw new ToolError(`Resource URI scheme "${scheme}:" is not allowed (${uri.slice(0, 80)}). Only relative paths, https and data: URIs are read.`, 'bad_uri');
    }
    if (scheme === 'https' || scheme === 'http' || kind === 'url') {
      const target = kind === 'url' ? new URL(uri, url).toString() : uri;
      const res = await guardedFetch(target, {
        maxBytes: L.maxInputBytes,
        timeoutMs: L.fetchTimeoutMs,
        maxRedirects: L.maxRedirects,
        resolve: ctx.resolve,
        signal: ctx.signal,
      });
      out = res.bytes;
    } else {
      let rel: string;
      try {
        rel = decodeURIComponent(uri);
      } catch {
        rel = uri;
      }
      if (path.isAbsolute(rel) || /^[a-z]:[\\/]/i.test(rel)) {
        throw new ToolError(`Absolute resource paths are not allowed: ${uri}`, 'bad_uri');
      }
      const abs = path.resolve(path.dirname(absPath!), rel);
      out = (await ctx.workspace!.readFile(abs, L.maxInputBytes)).bytes;
    }
    budget.add(out.length, uri);
    return out;
  };

  return { input: raw, name, format, bytes, display, kind, absPath, url, budget, resolveUri, signal: ctx.signal };
}

/** A self-contained in-memory GLB (e.g. a tool's own output) as a ModelSource. External URIs are refused. */
export function bytesSource(name: string, bytes: Uint8Array): ModelSource {
  const budget = new Budget(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  budget.add(bytes.byteLength, name);
  return {
    input: name,
    name,
    format: 'glb',
    bytes,
    display: name,
    kind: 'file',
    budget,
    resolveUri: async (uri) => {
      if (uri.startsWith('data:')) return decodeDataUri(uri, bytes.byteLength * 2);
      throw new ToolError(`${name} is self-contained; it cannot reference ${uri}.`, 'bad_uri');
    },
  };
}
