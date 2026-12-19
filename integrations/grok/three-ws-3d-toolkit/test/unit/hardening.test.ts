import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Document } from '@gltf-transform/core';
import { EXTMeshGPUInstancing, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { afterAll, describe, expect, it } from 'vitest';
import { makeConfig, rootProblem } from '../../src/config.js';
import { getIO } from '../../src/io/gltf.js';
import { readImageHeader } from '../../src/io/images.js';
import { loadModel } from '../../src/io/model.js';
import { openSource, safeName } from '../../src/io/source.js';
import { isPublicAddress } from '../../src/security/ssrf.js';
import { analyze, worldBounds } from '../../src/tools/analyze.js';
import { commentText, modelViewerCode, threeCode, type EmbedNeeds, type Framing } from '../../src/tools/embed.js';
import { FIXTURES, tmpWorkspace } from '../helpers.js';

// Regression tests for the hardening pass of 2026-12-19 (see docs/BUILD-NOTES.md, "Review summary", pass 1).

const t = tmpWorkspace('hardening-');
afterAll(() => t.cleanup());

describe('workspace root guard', () => {
  it('refuses an implicit root at the home directory or filesystem root', () => {
    const cwd = process.cwd();
    try {
      process.chdir(os.homedir());
      expect(rootProblem(makeConfig({}))).toMatch(/--root/);
      process.chdir('/');
      expect(rootProblem(makeConfig({}))).toMatch(/--root/);
    } finally {
      process.chdir(cwd);
    }
  });
  it('accepts an explicit root, a project cwd, and remote mode', () => {
    expect(rootProblem(makeConfig({ root: os.homedir() }))).toBeNull();
    expect(rootProblem(makeConfig({ root: FIXTURES }))).toBeNull();
    expect(rootProblem(makeConfig({ mode: 'remote' }))).toBeNull();
  });
});

describe('SSRF: IPv6 forms that embed IPv4', () => {
  it.each([
    ['::7f00:1', false], // IPv4-compatible loopback
    ['::a9fe:a9fe', false], // IPv4-compatible metadata IP
    ['::ffff:0:7f00:1', false], // SIIT IPv4-translated
    ['::ffff:0:808:808', false],
  ])('%s -> %s', (ip, expected) => {
    expect(isPublicAddress(ip)).toBe(expected);
  });
});

describe('file names from URLs', () => {
  it('decodes, strips separators and leading dots, never empty, survives bad escapes', () => {
    expect(safeName('my%20model.glb')).toBe('my model.glb');
    expect(safeName('..%2F..%2Fetc%2Fpasswd')).toBe('_.._etc_passwd');
    expect(safeName('%E0%A4%A.glb')).toBe('%E0%A4%A.glb');
    expect(safeName('')).toBe('model');
    expect(safeName('...')).toBe('model');
    expect(safeName('a%00b.glb')).toBe('a_b.glb');
  });
});

describe('embed output escapes untrusted model strings', () => {
  const f: Framing = { center: [0, 0, 0], position: [1, 1, 1], near: 0.01, far: 100, minDistance: 1.2, maxDistance: 10, fov: 45, radius: 1 };
  const evil = '"><script>alert(1)</script><!--';
  const n: EmbedNeeds = { draco: false, meshopt: false, ktx2: false, clip: evil, clips: [evil], attribution: `x --> */ ${evil}\nline2` };
  it('comment text has no terminators, tags or newlines', () => {
    const c = commentText(`a --> b */ c <!-- d\ne`);
    expect(c).not.toMatch(/-->|\*\/|<!--|\n|[<>]/);
  });
  it('model-viewer attributes are HTML-escaped', () => {
    const html = modelViewerCode(f, n, 'https://example.com/a".glb', { autoRotate: false, alt: evil });
    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&quot;&gt;&lt;script&gt;');
    expect(html).toContain('src="https://example.com/a&quot;.glb"');
  });
  it('three.js code keeps strings inside JS literals that cannot close a <script>', () => {
    const code = threeCode(f, n, "https://example.com/it's</script>.glb", { style: 'html', autoRotate: false, title: 't' });
    expect(code).not.toContain('</script>.glb');
    expect(code).not.toContain('<script>alert');
  });
});

describe('AVIF texture headers', () => {
  it('reads width and height from the ispe box', () => {
    const b = Buffer.alloc(64);
    b.writeUInt32BE(24, 0);
    b.write('ftypavif', 4, 'latin1');
    b.writeUInt32BE(20, 24);
    b.write('ispe', 28, 'latin1');
    b.writeUInt32BE(0, 32);
    b.writeUInt32BE(4096, 36);
    b.writeUInt32BE(2048, 40);
    expect(readImageHeader(b)).toEqual({ mime: 'image/avif', width: 4096, height: 2048 });
  });
});

describe('bounds of GPU-instanced meshes', () => {
  it('include every instance, not just the node', () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1, 1])).setBuffer(buf);
    const mesh = doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', pos));
    const inst = doc.createExtension(EXTMeshGPUInstancing);
    const tr = doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 100, 0, 0, 0, 0, -50])).setBuffer(buf);
    const node = doc.createNode().setMesh(mesh).setExtension('EXT_mesh_gpu_instancing', inst.createInstancedMesh().setAttribute('TRANSLATION', tr));
    const scene = doc.createScene().addChild(node);
    const b = worldBounds(scene)!;
    expect(b.min).toEqual([-1, -1, -51]);
    expect(b.max).toEqual([101, 1, 1]);
  });
});

describe('Draco is decoded in an isolated process', () => {
  it('a Draco-compressed GLB loads, with the same counts as the original', async () => {
    const io = await getIO();
    const doc = await io.read(path.join(FIXTURES, 'khronos', 'BoxTextured.glb'));
    doc.createExtension(KHRDracoMeshCompression).setRequired(true);
    fs.writeFileSync(path.join(t.dir, 'box-draco.glb'), await io.writeBinary(doc));
    const model = await loadModel(await openSource('box-draco.glb', t.ctx), t.ctx.config.limits);
    expect(model.facts.extensionsUsed).toContain('KHR_draco_mesh_compression');
    const a = analyze(model, { treeLimit: 0 });
    expect(a.counts.triangles).toBe(12);
    expect(a.counts.vertices).toBe(24);
  });
  it('corrupt Draco data is a clean tool error, not a crash', async () => {
    const io = await getIO();
    const doc = await io.read(path.join(FIXTURES, 'khronos', 'Box.glb'));
    doc.createExtension(KHRDracoMeshCompression).setRequired(true);
    const glb = Buffer.from(await io.writeBinary(doc));
    // Flip bytes in the binary chunk (after the JSON chunk) so the Draco stream is garbage.
    const jsonLen = glb.readUInt32LE(12);
    const binStart = 20 + jsonLen + 8;
    for (let i = binStart; i < glb.length; i++) glb[i] ^= 0x5a;
    fs.writeFileSync(path.join(t.dir, 'box-draco-bad.glb'), glb);
    await expect(loadModel(await openSource('box-draco-bad.glb', t.ctx), t.ctx.config.limits)).rejects.toThrow(/Draco/);
  });
});

// Review pass 2 (independent reviewer, 2026-12-19): regression tests for the verified findings.

describe('meshopt bomb without accessors', () => {
  it('is refused before glTF-Transform decodes the bufferView', async () => {
    const json = {
      asset: { version: '2.0' },
      extensionsUsed: ['EXT_meshopt_compression'],
      buffers: [{ byteLength: 16, uri: 'data:application/octet-stream;base64,' + Buffer.alloc(16).toString('base64') }],
      bufferViews: [{ buffer: 0, byteLength: 4_000_000_000, extensions: { EXT_meshopt_compression: { buffer: 0, byteLength: 16, byteStride: 4, count: 1_000_000_000, mode: 'ATTRIBUTES' } } }],
      accessors: [],
    };
    fs.writeFileSync(path.join(t.dir, 'meshopt-no-accessor.gltf'), JSON.stringify(json));
    await expect(loadModel(await openSource('meshopt-no-accessor.gltf', t.ctx), t.ctx.config.limits)).rejects.toThrow(/decompression bomb guard/);
  });
});

describe('render slots', () => {
  it('prewarm never queues and runs once per engine', async () => {
    const { RenderEngine } = await import('../../src/render/engine.js');
    const { prewarm } = await import('../../src/render/session.js');
    const engine = new RenderEngine(makeConfig({ root: t.dir, renderConcurrency: 1 }));
    const release = await engine.acquireSlot();
    // With the only slot held, 100 prewarms return at once instead of filling the queue.
    await Promise.all(Array.from({ length: 100 }, () => prewarm(engine, 1000)));
    expect(engine.tryAcquireSlot()).toBeNull();
    release();
    await engine.close();
  });
  it('a queued render is dropped when its signal aborts', async () => {
    const { RenderEngine } = await import('../../src/render/engine.js');
    const engine = new RenderEngine(makeConfig({ root: t.dir, renderConcurrency: 1 }));
    const release = await engine.acquireSlot();
    const ac = new AbortController();
    const waiting = engine.acquireSlot(ac.signal);
    ac.abort();
    await expect(waiting).rejects.toThrow(/Cancelled/);
    release();
    const again = engine.tryAcquireSlot();
    expect(again).not.toBeNull();
    again!();
    await engine.close();
  });
});

describe('texture headers', () => {
  it('images whose format or size cannot be read are refused', async () => {
    const { checkedImagePixels } = await import('../../src/io/images.js');
    expect(() => checkedImagePixels(Buffer.from('GIF89a\x01\x00\x01\x00'), 'Image 0', 1e6)).toThrow(/not a PNG/);
    const jpegNoSof = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...Buffer.alloc(14), 0xff, 0xd9]);
    expect(() => checkedImagePixels(jpegNoSof, 'Image 0', 1e6)).toThrow(/could not read its size/);
  });
  it('uncompressed KTX2 counts its real bytes per pixel', async () => {
    const { estimateGpuBytes } = await import('../../src/io/images.js');
    const basis = estimateGpuBytes({ mime: 'image/ktx2', width: 1024, height: 1024, vkFormat: 0 });
    const rgba8 = estimateGpuBytes({ mime: 'image/ktx2', width: 1024, height: 1024, vkFormat: 37 });
    expect(rgba8 / basis).toBeCloseTo(4, 5);
  });
});

describe('tilted models', () => {
  it('warns when a root node turns the model sideways', async () => {
    const io = await getIO();
    const doc = await io.read(path.join(FIXTURES, 'khronos', 'Box.glb'));
    const root = doc.getRoot().getDefaultScene()!.listChildren()[0];
    root.setRotation([0, 0, Math.SQRT1_2, Math.SQRT1_2]); // 90° about Z
    fs.writeFileSync(path.join(t.dir, 'box-sideways.glb'), await io.writeBinary(doc));
    const a = analyze(await loadModel(await openSource('box-sideways.glb', t.ctx), t.ctx.config.limits), { treeLimit: 0 });
    expect(a.warnings.join('\n')).toMatch(/sideways/);
  });
});

describe('embed framing', () => {
  it('near/far cover the whole zoom range, and R3F skips preload when KTX2 is needed', async () => {
    fs.copyFileSync(path.join(FIXTURES, 'khronos', 'Box.glb'), path.join(t.dir, 'box-embed.glb'));
    const a = analyze(await loadModel(await openSource('box-embed.glb', t.ctx), t.ctx.config.limits), { treeLimit: 0 });
    const { frameFromBounds, r3fCode, needsOf } = await import('../../src/tools/embed.js');
    const f = frameFromBounds(a);
    expect(f.near).toBeLessThan(f.minDistance - f.radius);
    expect(f.far).toBeGreaterThan(f.maxDistance + f.radius);
    const n = { ...needsOf(a), ktx2: true };
    const code = r3fCode(f, n, '/m.glb', { autoRotate: false });
    expect(code).not.toMatch(/useGLTF\.preload\(/);
    expect(code).toMatch(/minDistance=\{/);
  });

  it('model-viewer opens on the same three-quarter camera and field of view as the three.js embed', () => {
    // frameFromBounds puts the camera along (0.5, 0.35, 1) from the center: 26.57° around, 72.62° down from the pole.
    const f: Framing = { center: [0, 1, 0], position: [0.5, 1.35, 1], near: 0.01, far: 100, minDistance: 0.5, maxDistance: 4, fov: 45, radius: 0.4 };
    const n: EmbedNeeds = { draco: false, meshopt: false, ktx2: false, clip: null, clips: [], attribution: null };
    const html = modelViewerCode(f, n, '/m.glb', { autoRotate: false, alt: 'm' });
    const m = html.match(/camera-orbit="([\d.-]+)deg ([\d.-]+)deg ([\d.]+)m"/);
    expect(m, 'camera-orbit with theta, phi and a radius in meters').toBeTruthy();
    expect(Number(m![1])).toBeCloseTo(26.57, 1);
    expect(Number(m![2])).toBeCloseTo(72.62, 1);
    expect(Number(m![3])).toBeCloseTo(Math.hypot(0.5, 0.35, 1), 3);
    expect(html).toContain(' field-of-view="45deg"');
    expect(html).toContain('camera-target="0m 1m 0m"');
    // model-viewer's automatic limits (max field of view 30°, max radius from its own framing) would
    // otherwise clamp that camera tighter than the three.js embed; the zoom range matches OrbitControls.
    expect(html).toContain('max-field-of-view="45deg"');
    expect(html).toContain('min-camera-orbit="auto auto 0.5m"');
    expect(html).toContain('max-camera-orbit="auto auto 4m"');
  });
});

describe('workspace from MCP roots', () => {
  it('without --root, the client root becomes the workspace', async () => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
    const { ListRootsRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
    const { createServer } = await import('../../src/server.js');
    fs.copyFileSync(path.join(FIXTURES, 'khronos', 'Box.glb'), path.join(t.dir, 'from-roots.glb'));
    const cwd = process.cwd();
    process.chdir(os.homedir()); // what a host that starts servers in $HOME would do
    try {
      // A stand-in engine: this tool needs no browser, and the prewarm sees one already started.
      const engine = { prewarmStarted: true, tryAcquireSlot: () => null, close: async () => {} } as unknown as import('../../src/render/engine.js').RenderEngine;
      const { server, close } = createServer(makeConfig({}), { engine });
      const client = new Client({ name: 'roots-test', version: '1' }, { capabilities: { roots: {} } });
      client.setRequestHandler(ListRootsRequestSchema, async () => ({ roots: [{ uri: pathToFileURL(t.dir).href, name: 'project' }] }));
      const [a, b] = InMemoryTransport.createLinkedPair();
      await Promise.all([server.connect(a), client.connect(b)]);
      const r = (await client.callTool({ name: 'check_budget', arguments: { model: 'from-roots.glb', budget: 'mobile-web' } })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(r.isError, r.content[0].text).toBeFalsy();
      await client.close();
      await close();
    } finally {
      process.chdir(cwd);
    }
  });
});

// Review pass 3 (code review at high effort, abfc238..2eef840): regression tests.

describe('broad roots', () => {
  it('parents of the home directory count as too broad', async () => {
    const { isBroadRoot } = await import('../../src/config.js');
    expect(isBroadRoot('/')).toBe(true);
    expect(isBroadRoot(fs.realpathSync(os.homedir()))).toBe(true);
    expect(isBroadRoot(path.dirname(fs.realpathSync(os.homedir())))).toBe(true);
    expect(isBroadRoot(FIXTURES)).toBe(false);
  });
  it('a blocked workspace refuses file paths with the reason, URL tools are unaffected', async () => {
    const { BlockedWorkspace } = await import('../../src/security/paths.js');
    const ws = new BlockedWorkspace(t.dir, 'too broad: pass --root');
    await expect(openSource('a.glb', { config: t.ctx.config, workspace: ws })).rejects.toThrow(/too broad/);
    await expect(ws.resolveOutput('x.glb')).rejects.toThrow(/too broad/);
  });
});

describe('AVIF sizes', () => {
  const avif = (brand: string, compat: string[], ispes: Array<[number, number]>) => {
    const ftypLen = 16 + compat.length * 4;
    const b = Buffer.alloc(ftypLen + ispes.length * 20 + 16);
    b.writeUInt32BE(ftypLen, 0);
    b.write('ftyp', 4, 'latin1');
    b.write(brand, 8, 'latin1');
    compat.forEach((c, i) => b.write(c, 16 + i * 4, 'latin1'));
    ispes.forEach(([w, h], i) => {
      const o = ftypLen + i * 20;
      b.writeUInt32BE(20, o);
      b.write('ispe', o + 4, 'latin1');
      b.writeUInt32BE(w, o + 12);
      b.writeUInt32BE(h, o + 16);
    });
    return b;
  };
  it('the largest ispe box counts (a small tile cannot hide a huge grid)', () => {
    expect(readImageHeader(avif('avif', [], [[64, 64], [16384, 16384]]))).toMatchObject({ width: 16384, height: 16384 });
  });
  it('a mif1 major brand with avif among the compatible brands is AVIF', () => {
    expect(readImageHeader(avif('mif1', ['miaf', 'avif'], [[512, 256]]))).toMatchObject({ mime: 'image/avif', width: 512, height: 256 });
  });
});

describe('render_model save_to', () => {
  it('checks the turntable path before rendering anything', async () => {
    const { renderModelTool } = await import('../../src/tools/render.js');
    fs.copyFileSync(path.join(FIXTURES, 'khronos', 'Box.glb'), path.join(t.dir, 'save-box.glb'));
    fs.writeFileSync(path.join(t.dir, 'shot.webp'), 'existing');
    const engine = { acquireSlot: () => Promise.reject(new Error('must not render')) } as never;
    await expect(renderModelTool({ ...t.ctx, engine }, { model: 'save-box.glb', save_to: 'shot.png', turntable: {} })).rejects.toThrow(/exists/);
    expect(fs.existsSync(path.join(t.dir, 'shot.png'))).toBe(false);
  });
});

describe('convert_model keeps Draco', () => {
  it('a Draco input gives a Draco output', async () => {
    const { convertModelTool } = await import('../../src/tools/convert.js');
    const r = await convertModelTool({ ...t.ctx, engine: null as never }, { model: 'box-draco.glb', to: 'glb', output: 'box-draco.out.glb' });
    expect(r.text).toMatch(/Draco-compressed again/);
    const out = fs.readFileSync(path.join(t.dir, 'box-draco.out.glb'));
    expect(out.toString('latin1')).toContain('KHR_draco_mesh_compression');
  });
});
