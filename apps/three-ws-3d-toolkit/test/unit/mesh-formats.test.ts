import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadModel } from '../../src/io/model.js';
import { openSource } from '../../src/io/source.js';
import { tmpWorkspace } from '../helpers.js';

const t = tmpWorkspace('mesh-');
afterAll(() => t.cleanup());

const TRIANGLE = 'v 0 0 0\nv 1 0 0\nv 0 1 0\n';

async function load(name: string, obj: string, mtl?: string) {
  fs.writeFileSync(path.join(t.dir, `${name}.obj`), obj);
  if (mtl !== undefined) fs.writeFileSync(path.join(t.dir, `${name}.mtl`), mtl);
  return loadModel(await openSource(`${name}.obj`, t.ctx), t.ctx.config.limits);
}

async function material(name: string, mtl: string) {
  const m = await load(name, `mtllib ${name}.mtl\n${TRIANGLE}usemtl M\nf 1 2 3\n`, `newmtl M\nKd 1 1 1\n${mtl}\n`);
  return m.doc.getRoot().listMaterials().find((x) => x.getName() === 'M')!;
}

describe('OBJ materials', () => {
  it.each([
    ['d', 'd 0.25', 0.25, 'BLEND'],
    ['tr', 'Tr 0.75', 0.25, 'BLEND'],
    ['d-over-tr', 'd 0.5\nTr 0.9', 0.5, 'BLEND'],
    ['opaque', 'd 1.0', 1, 'OPAQUE'],
    ['clamped', 'd 7', 1, 'OPAQUE'],
    ['not-a-number', 'd -halo 0.5', 1, 'OPAQUE'],
  ])('opacity: %s', async (name, mtl, alpha, mode) => {
    const m = await material(`opacity-${name}`, mtl);
    expect(m.getBaseColorFactor()[3]).toBeCloseTo(alpha);
    expect(m.getAlphaMode()).toBe(mode);
  });

  it('roughness comes from Ns, and is 0.6 without a usable one', async () => {
    expect((await material('ns-50', 'Ns 50')).getRoughnessFactor()).toBeCloseTo(Math.sqrt(2 / 52));
    expect((await material('ns-0', 'Ns 0')).getRoughnessFactor()).toBeCloseTo(1);
    expect((await material('ns-none', '')).getRoughnessFactor()).toBeCloseTo(0.6);
    expect((await material('ns-bad', 'Ns shiny')).getRoughnessFactor()).toBeCloseTo(0.6);
  });
});

describe('OBJ material library lines', () => {
  it('finds mtllib with indentation, CRLF line ends and spaces in the name', async () => {
    const m = await load('my crate', `# made by hand\r\n\r\n \tmtllib  my crate.mtl \r\n${TRIANGLE}usemtl M\r\nf 1 2 3\r\n`, 'newmtl M\r\nKd 1 0 0\r\n');
    expect(m.doc.getRoot().listMaterials().map((x) => x.getName())).toContain('M');
  });

  it('finds mtllib on the first line of a file that starts with a byte order mark', async () => {
    const m = await load('bom', `\uFEFFmtllib bom.mtl\n${TRIANGLE}usemtl M\nf 1 2 3\n`, '\uFEFFnewmtl M\nKd 1 0 0\nd 0.5\n');
    const used = m.doc.getRoot().listMeshes()[0].listPrimitives()[0].getMaterial()!;
    expect(used.getName()).toBe('M');
    expect(used.getBaseColorFactor()).toEqual([1, 0, 0, 0.5]);
  });

  it.each([
    ['blank lines', '\n'.repeat(60_000)],
    ['carriage returns', '\r'.repeat(60_000)],
    ['a long run of spaces inside a mtllib line', `mtllib a${' '.repeat(60_000)}b\n`],
  ])('reads a file with %s quickly', async (name, filler) => {
    const started = Date.now();
    await load(`slow-${name.replace(/ /g, '-')}`, `${TRIANGLE}${filler}\nf 1 2 3\n`);
    expect(Date.now() - started).toBeLessThan(1_500);
  });
});

describe('OBJ material library limits', () => {
  it('reads a library named many times once', async () => {
    const m = await load('repeat', `${'mtllib repeat.mtl\n'.repeat(5_000)}${TRIANGLE}usemtl M\nf 1 2 3\n`, 'newmtl M\nKd 1 0 0\n');
    expect(m.doc.getRoot().listMaterials().filter((x) => x.getName() === 'M')).toHaveLength(1);
  });
  it('refuses more materials than the object limit, counted over all libraries', async () => {
    fs.writeFileSync(path.join(t.dir, 'lib-a.mtl'), 'newmtl A\nnewmtl B\n');
    fs.writeFileSync(path.join(t.dir, 'lib-b.mtl'), 'newmtl C\n');
    fs.writeFileSync(path.join(t.dir, 'libs.obj'), `mtllib lib-a.mtl\nmtllib lib-b.mtl\n${TRIANGLE}usemtl C\nf 1 2 3\n`);
    const read = async (maxObjects: number) => loadModel(await openSource('libs.obj', t.ctx), { ...t.ctx.config.limits, maxObjects });
    await expect(read(2)).rejects.toMatchObject({ code: 'too_many_objects' });
    await expect(read(3)).resolves.toBeTruthy();
  });
});
describe('OBJ material groups', () => {
  it('gives each group its own vertices, normals, UVs and colors', async () => {
    const m = await load(
      'groups',
      [
        'mtllib groups.mtl',
        'v 0 0 0 1 0 0\nv 1 0 0 1 0 0\nv 0 1 0 1 0 0',
        'v 5 0 0 0 0 1\nv 6 0 0 0 0 1\nv 5 1 0 0 0 1\nv 6 1 0 0 0 1',
        'vt 0 0\nvt 1 0\nvt 0 0.25',
        'vn 0 0 1\nvn 0 0 -1',
        'usemtl A\nf 1/1/1 2/2/1 3/3/1',
        'usemtl B\nf 4/1/2 5/2/2 6/3/2\nf 5/1/2 7/2/2 6/3/2',
        '',
      ].join('\n'),
      'newmtl A\nKd 1 0 0\nnewmtl B\nKd 0 0 1\n',
    );
    const [a, b] = m.doc.getRoot().listMeshes()[0].listPrimitives();
    // The vertices in face order, whatever order they are stored in.
    const corners = (prim: typeof a, semantic: string) => {
      const attr = prim.getAttribute(semantic)!;
      return [...prim.getIndices()!.getArray()!].map((i) => attr.getElement(i, []));
    };
    expect(a.getMaterial()!.getName()).toBe('A');
    expect(corners(a, 'POSITION')).toEqual([[0, 0, 0], [1, 0, 0], [0, 1, 0]]);
    expect(corners(a, 'NORMAL')).toEqual(Array(3).fill([0, 0, 1]));
    expect(corners(a, 'COLOR_0')).toEqual(Array(3).fill([1, 0, 0]));
    expect(b.getMaterial()!.getName()).toBe('B');
    expect(corners(b, 'POSITION')).toEqual([[5, 0, 0], [6, 0, 0], [5, 1, 0], [6, 0, 0], [6, 1, 0], [5, 1, 0]]);
    expect(corners(b, 'NORMAL')).toEqual(Array(6).fill([0, 0, -1]));
    expect(corners(b, 'TEXCOORD_0')).toEqual([[0, 1], [1, 1], [0, 0.75], [0, 1], [1, 1], [0, 0.75]]);
    expect(corners(b, 'COLOR_0')).toEqual(Array(6).fill([0, 0, 1]));
  });

  it('reads a large mesh with many small groups quickly', async () => {
    const groups = 3_000;
    const file = `${TRIANGLE}usemtl main\n${'f 1 2 3\n'.repeat(200_000)}${'usemtl a\nf 1 2 3\nusemtl b\nf 1 2 3\n'.repeat(groups / 2)}`;
    const started = Date.now();
    const m = await load('many-groups', file);
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(m.doc.getRoot().listMeshes()[0].listPrimitives()).toHaveLength(groups + 1);
  });

  it.each([
    ['material groups', 'usemtl a\nf 1 2 3\nusemtl b\nf 1 2 3\n'],
    ['objects', 'o a\nf 1 2 3\no b\nf 1 2 3\n'],
  ])('refuses more %s than the object limit', async (name, two) => {
    const file = `over-${name.replace(' ', '-')}.obj`;
    fs.writeFileSync(path.join(t.dir, file), `${TRIANGLE}${two.repeat(3)}`);
    const read = async (maxObjects: number) => loadModel(await openSource(file, t.ctx), { ...t.ctx.config.limits, maxObjects });
    await expect(read(5)).rejects.toMatchObject({ code: 'too_many_objects' });
    await expect(read(6)).resolves.toBeTruthy();
  });
});

describe('ASCII STL', () => {
  const facet = 'facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\n';
  const stl = async (name: string, text: string) => {
    fs.writeFileSync(path.join(t.dir, name), text);
    return loadModel(await openSource(name, t.ctx), t.ctx.config.limits);
  };

  it.each([
    ['solids', 'solid '.repeat(40_000)],
    ['facets', `solid x\n${'facet '.repeat(40_000)}endsolid`],
  ])('refuses a file of unfinished %s quickly', async (name, text) => {
    const started = Date.now();
    await expect(stl(`${name}.stl`, text)).rejects.toThrow(/Could not parse STL/);
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it('reads files with many facets and several solids', async () => {
    const m = await stl('good.stl', `solid facet a\n${facet.repeat(300)}endsolid facet a\n`.repeat(3));
    expect(m.doc.getRoot().listMeshes()[0].listPrimitives()[0].getIndices()!.getCount()).toBe(300 * 3 * 3);
  });
});
