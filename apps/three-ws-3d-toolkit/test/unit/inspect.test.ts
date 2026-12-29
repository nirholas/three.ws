import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { githubRawUrl, openSource } from '../../src/io/source.js';
import { loadModel } from '../../src/io/model.js';
import { analyze, summarize } from '../../src/tools/analyze.js';
import { checkBudget, summarizeBudget } from '../../src/tools/budget.js';
import { validateSource, summarizeValidation } from '../../src/tools/validate.js';
import { fixtureContext, tmpWorkspace } from '../helpers.js';

const ctx = fixtureContext();
const inspect = async (p: string, opts = {}) => analyze(await loadModel(await openSource(p, ctx), ctx.config.limits, opts));

describe('inspect_model', () => {
  it('Fox: skinned, animated, textured', async () => {
    const a = await inspect('khronos/Fox.glb');
    expect(a.counts.triangles).toBe(576);
    expect(a.counts.skins).toBe(1);
    expect(a.counts.joints).toBe(24);
    expect(a.animations.map((x) => x.name)).toEqual(['Survey', 'Walk', 'Run']);
    expect(a.animations[0].duration).toBeGreaterThan(1);
    expect(a.textures).toHaveLength(1);
    expect(a.textures[0].usedBy[0]).toMatch(/baseColorTexture/);
    expect(a.scale.verdict).toBe('huge');
    expect(a.scale.message).toMatch(/centimeters/);
    expect(a.sceneGraph.join('\n')).toMatch(/skin 24 joints/);
  });

  it('AnimatedMorphCube: morph targets', async () => {
    const a = await inspect('khronos/AnimatedMorphCube.glb');
    expect(a.counts.morphTargets).toBe(2);
    expect(a.animations[0].paths.weights).toBe(1);
  });

  it('crate: textured 1 m crate is in scale and Y-up', async () => {
    const a = await inspect('made/crate.glb');
    expect(a.counts.triangles).toBe(12);
    expect(a.counts.drawCalls).toBe(1);
    expect(a.bounds!.size).toEqual([1, 1, 1]);
    expect(a.scale.verdict).toBe('ok');
    expect(a.upAxis.likely).toBe('y');
    expect(a.upAxis.confidence).toBe('high');
    expect(a.topology).toMatchObject({ openEdges: 0, nonManifoldEdges: 0 });
    expect(a.warnings).toEqual([]);
  });

  it('wrong scale (cm) and tiny models are flagged', async () => {
    const big = await inspect('made/wrong-scale-cm.glb');
    expect(big.scale.verdict).toBe('huge');
    expect(big.warnings.join(' ')).toMatch(/centimeters \(1\.5 m/);
    const tiny = await inspect('made/tiny.glb');
    expect(tiny.scale.verdict).toBe('tiny');
  });

  it('Z-up pillar is detected', async () => {
    const a = await inspect('made/z-up.glb');
    expect(a.upAxis.likely).toBe('z');
    expect(a.warnings.join(' ')).toMatch(/Z-up/);
  });

  it('non-manifold mesh is reported', async () => {
    const a = await inspect('made/non-manifold.glb');
    expect(a.topology!.nonManifoldEdges).toBe(1);
    expect(a.topology!.openEdges).toBe(6);
    expect(a.warnings.join(' ')).toMatch(/non-manifold/);
  });

  it('missing texture is reported, not fatal', async () => {
    const a = await inspect('made/missing-texture.gltf');
    expect(a.missing).toEqual(['image 0: textures/missing.png']);
    expect(a.warnings.join(' ')).toMatch(/Missing image "textures\/missing.png"/);
  });

  it('invalid accessor fails with a clear message', async () => {
    await expect(inspect('made/invalid-accessor.glb')).rejects.toThrow(/reads out of bounds|runs past/);
  });

  it('HTML saved as .glb is explained', async () => {
    await expect(inspect('made/html-as-glb.glb')).rejects.toThrow(/HTML, not a model.*raw URL/);
  });

  it('glTF URIs cannot escape the workspace', async () => {
    await expect(inspect('made/escape-dotdot.gltf')).rejects.toThrow(/outside the workspace/);
    await expect(inspect('made/escape-file-uri.gltf')).rejects.toThrow(/scheme "file:"/);
    await expect(inspect('made/escape-absolute.gltf')).rejects.toThrow(/Absolute resource paths/);
  });

  it('multi-file glTF resolves its .bin and texture', async () => {
    const a = await inspect('made/crate-gltf/crate.gltf');
    expect(a.textures[0].width).toBe(64);
    expect(a.file.bytes).toBeGreaterThan(fs.statSync(path.join(ctx.config.root!, 'made/crate-gltf/crate.gltf')).size);
  });

  it('OBJ+MTL, STL and PLY are analyzed through conversion', async () => {
    const obj = await inspect('made/crate.obj');
    expect(obj.counts.triangles).toBe(12);
    expect(obj.textures).toHaveLength(1);
    expect(obj.materials[0].name).toBe('CrateMat');
    const stl = await inspect('made/block-zup-mm.stl');
    expect(stl.scale.verdict).toBe('huge');
    expect(stl.upAxis.likely).toBe('z');
    const fixed = await inspect('made/block-zup-mm-binary.stl', { sourceUnits: 'mm', sourceUp: 'z' });
    expect(fixed.bounds!.size.map((v) => +v.toFixed(3))).toEqual([0.02, 0.04, 0.02]);
    expect(fixed.upAxis.likely).toBe('y');
    const ply = await inspect('made/colored-cube.ply');
    expect(ply.meshes[0].primitives[0].attributes).toContain('COLOR_0');
    const pts = await inspect('made/points.ply');
    expect(pts.meshes[0].primitives[0].mode).toBe('POINTS');
    expect(pts.counts.vertices).toBe(2000);
  });

  it('summary text is readable', async () => {
    const s = summarize(await inspect('khronos/Fox.glb'));
    expect(s).toMatch(/576 triangles/);
    expect(s).toMatch(/"Walk"/);
  });
});

describe('things people pass in place of a model (newcomer test)', () => {
  const t = tmpWorkspace('notmodel-');
  afterAll(() => t.cleanup());

  it('a ZIP renamed to .glb is called a ZIP', async () => {
    // Local file header "PK\x03\x04", then junk: enough for the sniff.
    fs.writeFileSync(path.join(t.dir, 'download.glb'), Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), crypto.randomBytes(200)]));
    await expect(openSource('download.glb', t.ctx)).rejects.toThrow(/is a ZIP archive.*Unzip it/);
  });

  it('a GitHub /blob/ page URL gets its raw URL', () => {
    expect(githubRawUrl('https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/Models/Fox/glTF-Binary/Fox.glb')).toBe(
      'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/Fox/glTF-Binary/Fox.glb',
    );
    expect(githubRawUrl('https://github.com/o/r/blob/v1.2/a%20b.glb?raw=false#x')).toBe('https://raw.githubusercontent.com/o/r/v1.2/a%20b.glb');
    expect(githubRawUrl('https://raw.githubusercontent.com/o/r/main/a.glb')).toBeNull();
    expect(githubRawUrl('https://github.com/o/r/tree/main/models')).toBeNull();
  });

  it('OBJ textures that are not there are listed as missing, like glTF images (and audit flags them)', async () => {
    fs.copyFileSync(path.join(ctx.config.root!, 'made/crate.obj'), path.join(t.dir, 'crate.obj'));
    fs.writeFileSync(path.join(t.dir, 'crate.mtl'), fs.readFileSync(path.join(ctx.config.root!, 'made/crate.mtl'), 'utf8').replace(/map_Kd\s+\S+/, 'map_Kd textures/gone.jpg') + '\nnewmtl second\nKd 1 1 1\nmap_Kd textures/gone.jpg\n');
    const a = analyze(await loadModel(await openSource('crate.obj', t.ctx), t.ctx.config.limits));
    expect(a.missing).toEqual(['image 0: textures/gone.jpg']);
    expect(a.warnings.join(' ')).toMatch(/Missing image "textures\/gone.jpg"/);
    const { auditModelsTool } = await import('../../src/tools/audit.js');
    const r = await auditModelsTool({ ...t.ctx } as never, { validate: false });
    expect(r.text).toMatch(/crate\.obj.*MISSING_FILE/);
  });
});

describe('50 MB texture fixture', () => {
  const t = tmpWorkspace('bigtex-');
  let file = '';
  beforeAll(async () => {
    // 4096x4096 RGB noise does not compress: the PNG is ~50 MB.
    const raw = crypto.randomBytes(4096 * 4096 * 3);
    const png = await sharp(raw, { raw: { width: 4096, height: 4096, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
    const doc = new Document();
    const buf = doc.createBuffer();
    const tex = doc.createTexture('noise').setImage(png).setMimeType('image/png');
    const mat = doc.createMaterial('m').setBaseColorTexture(tex);
    const prim = doc
      .createPrimitive()
      .setMaterial(mat)
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buf))
      .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array([0, 0, 1, 0, 0, 1])).setBuffer(buf));
    doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)));
    file = path.join(t.dir, 'big-texture.glb');
    fs.writeFileSync(file, await new NodeIO().writeBinary(doc));
  }, 120_000);
  afterAll(() => t.cleanup());

  it('is flagged by inspect and check_budget', async () => {
    expect(fs.statSync(file).size).toBeGreaterThan(45 * 1024 * 1024);
    const a = analyze(await loadModel(await openSource('big-texture.glb', t.ctx), t.ctx.config.limits));
    expect(a.textures[0]).toMatchObject({ width: 4096, height: 4096 });
    expect(a.warnings.join(' ')).toMatch(/4096x4096/);
    const r = checkBudget(a, 'mobile-web');
    expect(r.pass).toBe(false);
    expect(r.over.map((l) => l.metric)).toEqual(expect.arrayContaining(['file size (with all resources)', 'largest texture side (px)', 'texture GPU memory (est.)']));
    expect(summarizeBudget(r, 'big-texture.glb')).toMatch(/OVER BUDGET/);
  });

  it('is refused when it breaks the per-texture pixel limit', async () => {
    const strict = { ...t.ctx, config: { ...t.ctx.config, limits: { ...t.ctx.config.limits, maxTexturePixels: 2048 * 2048 } } };
    await expect(loadModel(await openSource('big-texture.glb', strict), strict.config.limits)).rejects.toThrow(/per-texture limit/);
  });
});

describe('check_budget', () => {
  it('scene viewer rejects morph targets; quest passes the fox', async () => {
    const cube = await inspect('khronos/AnimatedMorphCube.glb');
    const sv = checkBudget(cube, 'ar-scene-viewer');
    expect(sv.pass).toBe(false);
    expect(sv.over.map((l) => l.metric)).toContain('morph targets');
    expect(checkBudget(await inspect('khronos/Fox.glb'), 'vr-quest').pass).toBe(true);
  });
});

describe('validate_model', () => {
  it('valid model', async () => {
    const r = await validateSource(await openSource('khronos/Fox.glb', ctx));
    expect(r.valid).toBe(true);
    expect(r.counts.errors).toBe(0);
  });
  it('invalid accessor is an error with a fix hint', async () => {
    const r = await validateSource(await openSource('made/invalid-accessor.glb', ctx));
    expect(r.valid).toBe(false);
    const codes = r.groups.error.map((g) => g.code);
    expect(codes.length).toBeGreaterThan(0);
    expect(summarizeValidation(r, 'x')).toMatch(/INVALID/);
  });
  it('missing texture is an IO_ERROR with a hint', async () => {
    const r = await validateSource(await openSource('made/missing-texture.gltf', ctx));
    const io = r.groups.error.find((g) => g.code === 'IO_ERROR');
    expect(io).toBeTruthy();
    expect(io!.hint).toMatch(/exists/);
  });
  it('validator external reads stay in the sandbox', async () => {
    const r = await validateSource(await openSource('made/escape-dotdot.gltf', ctx));
    expect(r.valid).toBe(false);
    expect(JSON.stringify(r.groups.error)).toMatch(/outside the workspace/);
  });
  it('non-glTF inputs get a clear message', async () => {
    await expect(validateSource(await openSource('made/crate.obj', ctx))).rejects.toThrow(/glTF and GLB only/);
  });
});
