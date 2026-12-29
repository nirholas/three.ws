import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadModel } from '../../src/io/model.js';
import { openSource } from '../../src/io/source.js';
import { tmpWorkspace } from '../helpers.js';

// Hand-built glTF files whose headers promise enormous decoded data. Each must be refused by the
// preflight, before any decoder (Draco, meshopt, image) allocates anything.
const t = tmpWorkspace('bombs-');
afterAll(() => t.cleanup());

function gltf(name: string, json: Record<string, unknown>, bin?: Buffer) {
  const buffers = bin ? [{ byteLength: bin.length, uri: 'data:application/octet-stream;base64,' + bin.toString('base64') }] : [];
  fs.writeFileSync(path.join(t.dir, name), JSON.stringify({ asset: { version: '2.0' }, buffers, ...json }));
  return name;
}
const load = async (name: string) => loadModel(await openSource(name, t.ctx), t.ctx.config.limits);

const png = (w: number, h: number) => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b[24] = 8;
  b[25] = 6;
  return b;
};
const ktx2 = (w: number, h: number) => {
  const b = Buffer.alloc(80);
  Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32LE(0, 12);
  b.writeUInt32LE(w, 20);
  b.writeUInt32LE(h, 24);
  b.writeUInt32LE(1, 40);
  return b;
};

describe('decompression bombs and oversized declarations', () => {
  it('Draco: accessor counts promising > 1 GB of vertices are refused before decoding', async () => {
    const name = gltf('draco-bomb.gltf', {
      extensionsUsed: ['KHR_draco_mesh_compression'],
      extensionsRequired: ['KHR_draco_mesh_compression'],
      bufferViews: [{ buffer: 0, byteLength: 16 }],
      accessors: [{ componentType: 5126, type: 'VEC3', count: 200_000_000 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } } }] }],
    }, Buffer.alloc(16));
    await expect(load(name)).rejects.toThrow(/decompression bomb guard/);
  });

  it('meshopt: a bufferView whose count × byteStride decodes past the budget is refused', async () => {
    const name = gltf('meshopt-bomb.gltf', {
      extensionsUsed: ['EXT_meshopt_compression'],
      extensionsRequired: ['EXT_meshopt_compression'],
      bufferViews: [{ buffer: 0, byteLength: 1_200_000_000, byteStride: 12, extensions: { EXT_meshopt_compression: { buffer: 0, byteLength: 16, byteStride: 12, count: 100_000_000, mode: 'ATTRIBUTES' } } }],
      accessors: [{ bufferView: 0, componentType: 5126, type: 'VEC3', count: 100_000_000 }],
    }, Buffer.alloc(16));
    await expect(load(name)).rejects.toThrow(/decompression bomb guard|over the limit/);
  });

  it('accessor reading past its bufferView is refused', async () => {
    const name = gltf('overread.gltf', {
      bufferViews: [{ buffer: 0, byteLength: 12 }],
      accessors: [{ bufferView: 0, componentType: 5126, type: 'VEC3', count: 1000 }],
    }, Buffer.alloc(12));
    await expect(load(name)).rejects.toThrow(/out of bounds/);
  });

  it('bufferView larger than its buffer is refused', async () => {
    const name = gltf('view-too-long.gltf', { bufferViews: [{ buffer: 0, byteLength: 1_000_000 }] }, Buffer.alloc(16));
    await expect(load(name)).rejects.toThrow(/runs past the end/);
  });

  it('PNG whose header claims 100000×100000 is refused without decoding', async () => {
    const name = gltf('png-bomb.gltf', { images: [{ uri: 'data:image/png;base64,' + png(100_000, 100_000).toString('base64') }] });
    await expect(load(name)).rejects.toThrow(/per-texture limit/);
  });

  it('KTX2 whose header claims 65536×65536 is refused without transcoding', async () => {
    const name = gltf('ktx2-bomb.gltf', { extensionsUsed: ['KHR_texture_basisu'], images: [{ uri: 'data:image/ktx2;base64,' + ktx2(65_536, 65_536).toString('base64') }] });
    await expect(load(name)).rejects.toThrow(/per-texture limit/);
  });

  it('many large textures together are refused by the total pixel budget', async () => {
    const images = Array.from({ length: 20 }, () => ({ uri: 'data:image/png;base64,' + png(16_384, 16_384).toString('base64') }));
    const name = gltf('png-many.gltf', { images });
    await expect(load(name)).rejects.toThrow(/Textures total more than/);
  });

  it('data: URI larger than the input limit is refused before decoding', async () => {
    const strict = { ...t.ctx, config: { ...t.ctx.config, limits: { ...t.ctx.config.limits, maxInputBytes: 1024 } } };
    const name = gltf('big-data-uri.gltf', { buffers: [{ byteLength: 4000, uri: 'data:application/octet-stream;base64,' + Buffer.alloc(4000).toString('base64') }] });
    // The .gltf itself is under the cap only if small; raise the file cap but keep resources tiny.
    strict.config.limits.maxInputBytes = 1024 * 16;
    const src = await openSource(name, strict);
    strict.config.limits.maxInputBytes = 1024;
    await expect(loadModel(src, strict.config.limits)).rejects.toThrow(/data: URI decodes to/);
  });

  it('object-count limits stop JSON with millions of nodes', async () => {
    const strict = { ...t.ctx.config.limits, maxObjects: 1000 };
    const name = gltf('many-nodes.gltf', { nodes: Array.from({ length: 1001 }, () => ({})) });
    await expect(loadModel(await openSource(name, t.ctx), strict)).rejects.toThrow(/1001 nodes, over the limit/);
  });

  it('glTF 1.0 files get a clear upgrade message', async () => {
    fs.writeFileSync(path.join(t.dir, 'v1.gltf'), JSON.stringify({ asset: { version: '1.0' } }));
    await expect(load('v1.gltf')).rejects.toThrow(/Only glTF 2.0/);
  });
});
