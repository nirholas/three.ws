import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Logger, NodeIO, type Document, type JSONDocument } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { ToolError, type Limits } from '../config.js';
import { PLACEHOLDER_PNG, checkedImagePixels } from './images.js';
import type { ModelSource } from './source.js';

// glTF JSON is loosely typed on purpose: inputs are untrusted and may be malformed.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type GltfJson = Record<string, any>;

export interface LoadedGltf {
  json: GltfJson;
  resources: Record<string, Uint8Array>;
  container: 'glb' | 'gltf';
  /** Resources that could not be read. Images are replaced by a 1x1 placeholder; missing buffers are fatal. */
  missing: Array<{ uri: string; kind: 'image' | 'buffer'; index: number; reason: string }>;
}

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
export const GLB_BUFFER = '@glb.bin';

export function parseGlb(bytes: Uint8Array): { json: GltfJson; bin: Uint8Array | null } {
  if (bytes.length < 20) throw new ToolError('GLB is truncated (shorter than its 20-byte header).', 'bad_glb');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) throw new ToolError('Not a GLB: missing "glTF" magic.', 'bad_glb');
  const version = dv.getUint32(4, true);
  if (version !== 2) throw new ToolError(`GLB container version ${version} is not supported (only glTF 2.0).`, 'bad_glb');
  const length = dv.getUint32(8, true);
  if (length > bytes.length) throw new ToolError(`GLB header says ${length} bytes but the file has ${bytes.length}; it is truncated.`, 'bad_glb');
  let off = 12;
  let json: GltfJson | null = null;
  let bin: Uint8Array | null = null;
  while (off + 8 <= length) {
    const chunkLen = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const start = off + 8;
    if (start + chunkLen > length) throw new ToolError('GLB chunk runs past the end of the file.', 'bad_glb');
    const data = bytes.subarray(start, start + chunkLen);
    if (type === CHUNK_JSON && !json) {
      try {
        json = JSON.parse(Buffer.from(data).toString('utf8'));
      } catch (e) {
        throw new ToolError(`GLB JSON chunk is not valid JSON: ${(e as Error).message}`, 'bad_glb');
      }
    } else if (type === CHUNK_BIN && !bin) {
      bin = data;
    }
    off = start + chunkLen;
  }
  if (!json) throw new ToolError('GLB has no JSON chunk.', 'bad_glb');
  return { json, bin };
}

function parseGltfJson(bytes: Uint8Array): GltfJson {
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch (e) {
    throw new ToolError(`.gltf file is not valid JSON: ${(e as Error).message}`, 'bad_gltf');
  }
}

const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

/** Load glTF JSON and every resource through the sandboxed resolver, then run preflight checks. */
export async function loadGltf(src: ModelSource, limits: Limits): Promise<LoadedGltf> {
  let json: GltfJson;
  const resources: Record<string, Uint8Array> = {};
  let container: 'glb' | 'gltf';
  if (src.format === 'glb') {
    const glb = parseGlb(src.bytes);
    json = glb.json;
    if (glb.bin) resources[GLB_BUFFER] = glb.bin;
    container = 'glb';
  } else if (src.format === 'gltf') {
    json = parseGltfJson(src.bytes);
    container = 'gltf';
  } else {
    throw new ToolError(`Internal: loadGltf called for ${src.format}`, 'internal');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ToolError('glTF root is not a JSON object.', 'bad_gltf');
  const version = String(json.asset?.version ?? '');
  if (!version.startsWith('2')) {
    throw new ToolError(
      `glTF asset.version is "${version || 'missing'}". Only glTF 2.0 is supported; glTF 1.0 files must be upgraded (Blender or gltf-pipeline can do it).`,
      'unsupported_version',
    );
  }
  preflightCounts(json, limits);

  const missing: LoadedGltf['missing'] = [];
  const buffers: GltfJson[] = Array.isArray(json.buffers) ? json.buffers : [];
  const images: GltfJson[] = Array.isArray(json.images) ? json.images : [];

  // GLB: the first buffer without a uri is the BIN chunk.
  if (container === 'glb' && buffers[0] && buffers[0].uri === undefined && resources[GLB_BUFFER]) {
    // glTF-Transform maps it automatically.
  }
  for (let i = 0; i < buffers.length; i++) {
    const b = buffers[i];
    if (typeof b?.uri !== 'string') continue;
    try {
      resources[b.uri] = await src.resolveUri(b.uri);
    } catch (e) {
      const reason = (e as Error).message;
      if (e instanceof ToolError && (e.code === 'too_large' || e.code === 'too_many_resources' || e.code === 'ssrf_blocked' || e.code === 'outside_root' || e.code === 'bad_uri')) throw e;
      missing.push({ uri: b.uri, kind: 'buffer', index: i, reason });
    }
  }
  for (let i = 0; i < images.length; i++) {
    const im = images[i];
    if (typeof im?.uri !== 'string') continue;
    try {
      resources[im.uri] = await src.resolveUri(im.uri);
    } catch (e) {
      if (e instanceof ToolError && (e.code === 'too_large' || e.code === 'too_many_resources')) throw e;
      missing.push({ uri: im.uri.startsWith('data:') ? 'data:…' : im.uri, kind: 'image', index: i, reason: (e as Error).message });
      resources[im.uri] = PLACEHOLDER_PNG;
    }
  }
  const missingBuffers = missing.filter((m) => m.kind === 'buffer');
  if (missingBuffers.length) {
    throw new ToolError(
      `Missing buffer file(s): ${missingBuffers.map((m) => `${m.uri} (${m.reason})`).join('; ')}. A .gltf needs its .bin next to it; pack it as a GLB to avoid this.`,
      'missing_buffer',
    );
  }
  preflightData(json, resources, limits);
  return { json, resources, container, missing };
}

function arr(json: GltfJson, key: string): GltfJson[] {
  return Array.isArray(json[key]) ? json[key] : [];
}

function preflightCounts(json: GltfJson, L: Limits): void {
  for (const key of ['nodes', 'meshes', 'accessors', 'bufferViews', 'buffers', 'materials', 'textures', 'images', 'samplers', 'animations', 'skins', 'cameras', 'scenes']) {
    const n = arr(json, key).length;
    if (n > L.maxObjects) throw new ToolError(`glTF declares ${n} ${key}, over the limit of ${L.maxObjects}.`, 'too_many_objects');
  }
  let channels = 0;
  for (const a of arr(json, 'animations')) channels += Array.isArray(a?.channels) ? a.channels.length : 0;
  if (channels > L.maxObjects) throw new ToolError(`glTF declares ${channels} animation channels, over the limit.`, 'too_many_objects');
  let prims = 0;
  for (const m of arr(json, 'meshes')) prims += Array.isArray(m?.primitives) ? m.primitives.length : 0;
  if (prims > L.maxObjects) throw new ToolError(`glTF declares ${prims} primitives, over the limit.`, 'too_many_objects');
}

/**
 * Check declared sizes against real data and the decode budget, before any decoder runs.
 * This is what stops accessor overreads, Draco/meshopt decompression bombs and huge textures.
 */
function preflightData(json: GltfJson, resources: Record<string, Uint8Array>, L: Limits): void {
  const buffers = arr(json, 'buffers');
  const views = arr(json, 'bufferViews');
  const bufLen = (i: number): number | null => {
    const b = buffers[i];
    if (!b) return null;
    if (typeof b.uri === 'string') return resources[b.uri]?.length ?? null;
    if (i === 0 && resources[GLB_BUFFER]) return resources[GLB_BUFFER].length;
    // EXT_meshopt_compression fallback buffers have no data on purpose.
    return null;
  };
  let decoded = 0;
  for (let i = 0; i < views.length; i++) {
    const v = views[i];
    const len = Number(v?.byteLength);
    if (!Number.isFinite(len) || len < 0) throw new ToolError(`bufferView ${i} has an invalid byteLength.`, 'invalid_gltf');
    const mopt = v?.extensions?.EXT_meshopt_compression ?? v?.extensions?.KHR_meshopt_compression;
    if (mopt) {
      const out = Number(mopt.count) * Number(mopt.byteStride);
      if (!Number.isFinite(out) || out < 0) throw new ToolError(`bufferView ${i} meshopt count/byteStride invalid.`, 'invalid_gltf');
      decoded += out;
      const srcLen = bufLen(Number(mopt.buffer));
      if (srcLen !== null && Number(mopt.byteOffset ?? 0) + Number(mopt.byteLength) > srcLen) {
        throw new ToolError(`bufferView ${i} meshopt data runs past the end of buffer ${mopt.buffer}.`, 'invalid_gltf');
      }
      continue;
    }
    const bl = bufLen(Number(v?.buffer));
    if (bl !== null && Number(v.byteOffset ?? 0) + len > bl) {
      throw new ToolError(
        `bufferView ${i} (offset ${v.byteOffset ?? 0}, length ${len}) runs past the end of buffer ${v.buffer} (${bl} bytes). The file is truncated or corrupt; run validate_model for details.`,
        'invalid_gltf',
      );
    }
  }
  // glTF-Transform decodes every meshopt bufferView, referenced or not: check before accessors.
  const bomb = () =>
    new ToolError(`Model declares more than ${L.maxDecodedBytes} bytes of decoded geometry and animation data (decompression bomb guard).`, 'too_large');
  if (decoded > L.maxDecodedBytes) throw bomb();
  const accessors = arr(json, 'accessors');
  for (let i = 0; i < accessors.length; i++) {
    const a = accessors[i];
    const comp = COMPONENT_BYTES[a?.componentType];
    const ncomp = TYPE_COMPONENTS[a?.type];
    const count = Number(a?.count);
    if (!comp || !ncomp || !Number.isInteger(count) || count < 0) {
      throw new ToolError(`accessor ${i} has an invalid componentType, type or count. Run validate_model for details.`, 'invalid_gltf');
    }
    const elem = comp * ncomp;
    decoded += count * elem;
    if (a.bufferView !== undefined) {
      const v = views[a.bufferView];
      if (!v) throw new ToolError(`accessor ${i} points at missing bufferView ${a.bufferView}.`, 'invalid_gltf');
      const stride = Number(v.byteStride) || elem;
      const need = Number(a.byteOffset ?? 0) + (count > 0 ? (count - 1) * stride + elem : 0);
      const viewLen = v.extensions?.EXT_meshopt_compression || v.extensions?.KHR_meshopt_compression ? Number(v.byteLength) : Number(v.byteLength);
      if (need > viewLen) {
        throw new ToolError(
          `accessor ${i} needs ${need} bytes but its bufferView ${a.bufferView} has ${viewLen}. This accessor reads out of bounds; run validate_model for the exact error.`,
          'invalid_gltf',
        );
      }
    }
    if (a.sparse) {
      const sc = Number(a.sparse.count);
      if (!Number.isInteger(sc) || sc < 1 || sc > count) throw new ToolError(`accessor ${i} has an invalid sparse count.`, 'invalid_gltf');
      decoded += sc * (elem + 4);
    }
    if (decoded > L.maxDecodedBytes) throw bomb();
  }
  let totalPx = 0;
  arr(json, 'images').forEach((im, i) => {
    let bytes: Uint8Array | undefined;
    if (typeof im?.uri === 'string') bytes = resources[im.uri];
    else if (im?.bufferView !== undefined) {
      const v = views[im.bufferView];
      const b = v && (typeof buffers[v.buffer]?.uri === 'string' ? resources[buffers[v.buffer].uri] : v.buffer === 0 ? resources[GLB_BUFFER] : undefined);
      if (b && v) bytes = b.subarray(Number(v.byteOffset ?? 0), Number(v.byteOffset ?? 0) + Number(v.byteLength));
    }
    if (!bytes) return;
    totalPx += checkedImagePixels(bytes, `Image ${i}`, L.maxTexturePixels);
    if (totalPx > L.maxTotalTexturePixels) {
      throw new ToolError(`Textures total more than ${L.maxTotalTexturePixels} pixels.`, 'too_large');
    }
  });
}

let ioPromise: Promise<NodeIO> | null = null;

/** A NodeIO with every extension glTF-Transform knows, plus Draco and meshopt codecs. */
export function getIO(): Promise<NodeIO> {
  if (!ioPromise) {
    ioPromise = (async () => {
      const draco3d = (await import('draco3dgltf')).default;
      await MeshoptDecoder.ready;
      await MeshoptEncoder.ready;
      // NodeIO's own file reading is never used: resources come from the sandboxed resolver.
      // No Draco *decoder* in this process on purpose: Draco is decoded in a child process
      // (decodeDracoIsolated) so a decompression bomb cannot take the server down.
      // WARN, not the default INFO: transforms would otherwise log every step (to stdout, via console.info).
      return new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN)).registerExtensions(ALL_EXTENSIONS).registerDependencies({
        'draco3d.encoder': await draco3d.createEncoderModule(),
        'meshopt.decoder': MeshoptDecoder,
        'meshopt.encoder': MeshoptEncoder,
      });
    })();
  }
  return ioPromise;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const DRACO_WORKER = [path.resolve(here, '..', '..', 'workers', 'draco-decode.mjs'), path.resolve(here, '..', 'workers', 'draco-decode.mjs')].find((p) => fs.existsSync(p))!;

/** True when the glTF uses Draco anywhere. */
export function usesDraco(json: GltfJson): boolean {
  return Array.isArray(json.extensionsUsed) && json.extensionsUsed.includes('KHR_draco_mesh_compression');
}

/**
 * Decode Draco in a child process with a time limit and send back an uncompressed GLB, which
 * then goes through the same preflight as any other file (with the real, decoded sizes).
 */
// At most two decoder processes at a time, whatever the number of concurrent requests: each may
// legitimately use a lot of memory, and the server must stay within its container's limit.
let dracoActive = 0;
const dracoWaiting: Array<() => void> = [];
async function dracoSlot(signal?: AbortSignal): Promise<() => void> {
  if (dracoActive >= 2) {
    if (dracoWaiting.length >= 32) throw new ToolError('Too many Draco models are being decoded. Retry shortly.', 'busy');
    await new Promise<void>((resolve, reject) => {
      const go = () => {
        signal?.removeEventListener('abort', stop);
        resolve();
      };
      const stop = () => {
        const i = dracoWaiting.indexOf(go);
        if (i >= 0) dracoWaiting.splice(i, 1);
        reject(new ToolError('Cancelled.', 'cancelled'));
      };
      signal?.addEventListener('abort', stop, { once: true });
      dracoWaiting.push(go);
    });
  } else dracoActive++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const next = dracoWaiting.shift();
    if (next) next();
    else dracoActive--;
  };
}

export async function decodeDracoIsolated(g: LoadedGltf, limits: Limits, signal?: AbortSignal): Promise<LoadedGltf> {
  if (signal?.aborted) throw new ToolError('Cancelled.', 'cancelled');
  const releaseSlot = await dracoSlot(signal);
  try {
    return await decodeInChild(g, limits, signal);
  } finally {
    releaseSlot();
  }
}

async function decodeInChild(g: LoadedGltf, limits: Limits, signal?: AbortSignal): Promise<LoadedGltf> {
  const child = fork(DRACO_WORKER, [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: ['--max-old-space-size=2048'] });
  try {
    const result = await new Promise<{ glb?: Uint8Array; error?: string; code?: string }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new ToolError('Draco decoding took too long and was stopped.', 'timeout')), limits.requestTimeoutMs);
      signal?.addEventListener('abort', () => reject(new ToolError('Cancelled.', 'cancelled')), { once: true });
      child.once('message', (m) => {
        clearTimeout(timer);
        resolve(m as { glb?: Uint8Array; error?: string });
      });
      // A failed fork (EAGAIN, ENOMEM) or a failed IPC send is an 'error' event: without a
      // listener it would crash the server.
      child.once('error', (e) => {
        clearTimeout(timer);
        reject(new ToolError(`Could not run the Draco decoder process: ${e.message}`, 'decoder_failed'));
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        reject(new ToolError(`Draco decoding failed (decoder process ended: ${signal ?? `exit ${code}`}). The compressed geometry is corrupt or decodes to more memory than allowed.`, 'too_large'));
      });
      child.send({ json: g.json, resources: g.resources, maxDecodedBytes: limits.maxDecodedBytes }, (e) => {
        if (e) {
          clearTimeout(timer);
          reject(new ToolError(`Could not send the model to the Draco decoder: ${e.message}`, 'decoder_failed'));
        }
      });
    });
    if (result.error || !result.glb) throw new ToolError(result.error ?? 'Draco decoding returned nothing.', result.code ?? 'parse_failed');
    const glb = parseGlb(new Uint8Array(result.glb.buffer, result.glb.byteOffset, result.glb.byteLength));
    const decoded: LoadedGltf = { json: glb.json, resources: glb.bin ? { [GLB_BUFFER]: glb.bin } : {}, container: 'glb', missing: g.missing };
    preflightCounts(decoded.json, limits);
    preflightData(decoded.json, decoded.resources, limits);
    return decoded;
  } finally {
    child.kill('SIGKILL');
  }
}

export async function toDocument(g: LoadedGltf, limits?: Limits, signal?: AbortSignal): Promise<Document> {
  const io = await getIO();
  if (usesDraco(g.json)) {
    if (!limits) throw new ToolError('Internal: Draco decoding needs limits.', 'internal');
    g = await decodeDracoIsolated(g, limits, signal);
  }
  if (signal?.aborted) throw new ToolError('Cancelled.', 'cancelled');
  const jsonDoc = { json: g.json, resources: { ...g.resources } } as unknown as JSONDocument;
  try {
    return await io.readJSON(jsonDoc);
  } catch (e) {
    throw new ToolError(`Could not parse the glTF: ${(e as Error).message}. Run validate_model for details.`, 'parse_failed');
  }
}

/** Raw (pre-parse) facts the Document API does not keep. */
export function rawFacts(json: GltfJson) {
  return {
    generator: typeof json.asset?.generator === 'string' ? json.asset.generator : null,
    copyright: typeof json.asset?.copyright === 'string' ? json.asset.copyright : null,
    assetExtras: json.asset?.extras ?? null,
    extensionsUsed: Array.isArray(json.extensionsUsed) ? (json.extensionsUsed as string[]) : [],
    extensionsRequired: Array.isArray(json.extensionsRequired) ? (json.extensionsRequired as string[]) : [],
  };
}
