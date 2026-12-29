#!/usr/bin/env node
// Generates the hand-made test fixtures in test/fixtures/made/. All of them are original
// work released under CC0-1.0 with this repository (see NOTICE). Deterministic: re-running
// produces identical files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '..', 'test', 'fixtures', 'made');
fs.mkdirSync(out, { recursive: true });
const io = new NodeIO();

/** Unit cube centered at origin, 24 vertices (flat normals), with UVs. */
function cube(sx = 1, sy = 1, sz = 1, offset = [0, 0, 0]) {
  const faces = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  const pos = [], nor = [], uv = [], idx = [];
  for (const [n, u, v] of faces) {
    const base = pos.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [0, 1, 2].map((i) => (n[i] + a * u[i] + b * v[i]) * 0.5);
      pos.push(p[0] * sx + offset[0], p[1] * sy + offset[1], p[2] * sz + offset[2]);
      nor.push(...n);
      uv.push((a + 1) / 2, 1 - (b + 1) / 2);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), uv: new Float32Array(uv), idx: new Uint16Array(idx) };
}

function docWithMesh(name, geo, { color = [0.8, 0.3, 0.2, 1], texture = null, textureUri = null } = {}) {
  const doc = new Document();
  doc.getRoot().getAsset().generator = 'three-ws-3d-toolkit fixtures';
  const buf = doc.createBuffer();
  const mat = doc.createMaterial(name + '_mat').setBaseColorFactor(color).setMetallicFactor(0).setRoughnessFactor(0.7);
  if (texture) {
    const t = doc.createTexture('tex').setImage(texture).setMimeType('image/png');
    if (textureUri) t.setURI(textureUri);
    mat.setBaseColorTexture(t).setBaseColorFactor([1, 1, 1, 1]);
  }
  const prim = doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(geo.pos).setBuffer(buf))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(geo.idx).setBuffer(buf));
  if (geo.nor) prim.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(geo.nor).setBuffer(buf));
  if (geo.uv) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(geo.uv).setBuffer(buf));
  const mesh = doc.createMesh(name).addPrimitive(prim);
  const node = doc.createNode(name).setMesh(mesh);
  const scene = doc.createScene('Scene').addChild(node);
  doc.getRoot().setDefaultScene(scene);
  return { doc, node };
}

async function checker(size = 64, cells = 8) {
  const px = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const on = (Math.floor((x * cells) / size) + Math.floor((y * cells) / size)) % 2 === 0;
    const i = (y * size + x) * 3;
    px[i] = on ? 240 : 30; px[i + 1] = on ? 200 : 90; px[i + 2] = on ? 40 : 160;
  }
  return new Uint8Array(await sharp(px, { raw: { width: size, height: size, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer());
}

const write = async (file, doc) => {
  const full = path.join(out, file);
  if (file.endsWith('.glb')) fs.writeFileSync(full, await io.writeBinary(doc));
  else await io.write(full, doc);
  console.log('wrote', path.relative(process.cwd(), full));
};

// 1. A good, textured crate (1 m) — the baseline for most tests.
const tex = await checker();
{
  const { doc } = docWithMesh('Crate', cube(1, 1, 1, [0, 0.5, 0]), { texture: tex });
  await write('crate.glb', doc);
}
// 2. Wrong scale: a 1.5 m crate authored in centimeters (150 units).
{
  const { doc } = docWithMesh('CrateCm', cube(150, 150, 150, [0, 75, 0]));
  await write('wrong-scale-cm.glb', doc);
}
// 3. Tiny: a 2 mm object exported as if meters were millimeters.
{
  const { doc } = docWithMesh('Tiny', cube(0.002, 0.002, 0.002, [0, 0.001, 0]));
  await write('tiny.glb', doc);
}
// 4. Z-up: a 2 m tall pillar standing on the XY plane (as CAD/Blender-without-conversion exports look).
{
  const { doc } = docWithMesh('PillarZUp', cube(0.4, 0.4, 2, [0, 0, 1]));
  await write('z-up.glb', doc);
}
// 5. Missing texture: a .gltf pointing at textures/missing.png that does not exist.
{
  const { doc } = docWithMesh('MissingTex', cube(1, 1, 1, [0, 0.5, 0]), { texture: tex, textureUri: 'textures/missing.png' });
  const { json, resources } = await io.writeJSON(doc, { basename: 'missing-texture' });
  const binUri = json.buffers[0].uri;
  json.buffers[0].uri = 'data:application/octet-stream;base64,' + Buffer.from(resources[binUri]).toString('base64');
  fs.writeFileSync(path.join(out, 'missing-texture.gltf'), JSON.stringify(json, null, 2));
  console.log('wrote missing-texture.gltf');
}
// 6. Invalid accessor: POSITION claims more vertices than its bufferView holds.
{
  const { doc } = docWithMesh('BadAccessor', cube());
  const glb = await io.writeBinary(doc);
  const dv = new DataView(glb.buffer, glb.byteOffset);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(Buffer.from(glb.subarray(20, 20 + jsonLen)).toString('utf8'));
  const posIdx = json.meshes[0].primitives[0].attributes.POSITION;
  json.accessors[posIdx].count = 5000;
  let text = JSON.stringify(json);
  while (Buffer.byteLength(text) % 4) text += ' ';
  const jsonBytes = Buffer.from(text);
  const bin = glb.subarray(20 + jsonLen);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + jsonBytes.length + bin.length, 8);
  header.writeUInt32LE(jsonBytes.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  fs.writeFileSync(path.join(out, 'invalid-accessor.glb'), Buffer.concat([header, jsonBytes, bin]));
  console.log('wrote invalid-accessor.glb');
}
// 7. Non-manifold: three triangles sharing one edge (a "fin"), plus an open boundary.
{
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0.5, 1, 0, 0.5, -1, 0, 0.5, 0, 1]);
  const idx = new Uint16Array([0, 1, 2, 1, 0, 3, 0, 1, 4]);
  const { doc } = docWithMesh('Fin', { pos, idx });
  await write('non-manifold.glb', doc);
}
// 8. Path-escape attempts: buffer and image URIs that try to leave the workspace.
{
  const { doc } = docWithMesh('Escape', cube(), { texture: tex, textureUri: '../../../../../../etc/passwd' });
  const { json } = await io.writeJSON(doc, { basename: 'escape' });
  json.buffers[0].uri = '../../../../../../../etc/hostname';
  fs.writeFileSync(path.join(out, 'escape-dotdot.gltf'), JSON.stringify(json, null, 2));
  json.buffers[0].uri = 'file:///etc/hostname';
  fs.writeFileSync(path.join(out, 'escape-file-uri.gltf'), JSON.stringify(json, null, 2));
  json.buffers[0].uri = '/etc/hostname';
  fs.writeFileSync(path.join(out, 'escape-absolute.gltf'), JSON.stringify(json, null, 2));
  console.log('wrote escape-*.gltf');
}
// 9. Multi-file glTF (gltf + bin + png) for conversion and resource resolution tests.
{
  const { doc } = docWithMesh('Crate', cube(1, 1, 1, [0, 0.5, 0]), { texture: tex, textureUri: 'crate-texture.png' });
  const dir = path.join(out, 'crate-gltf');
  fs.mkdirSync(dir, { recursive: true });
  await io.write(path.join(dir, 'crate.gltf'), doc);
  console.log('wrote crate-gltf/');
}
// 10. OBJ with MTL and texture, STL (ASCII and binary, Z-up millimeters), PLY (mesh with colors, point cloud).
{
  const c = cube(1, 1, 1, [0, 0.5, 0]);
  let obj = '# three-ws-3d-toolkit fixture (CC0)\nmtllib crate.mtl\no Crate\n';
  for (let i = 0; i < c.pos.length; i += 3) obj += `v ${c.pos[i]} ${c.pos[i + 1]} ${c.pos[i + 2]}\n`;
  for (let i = 0; i < c.uv.length; i += 2) obj += `vt ${c.uv[i]} ${1 - c.uv[i + 1]}\n`;
  for (let i = 0; i < c.nor.length; i += 3) obj += `vn ${c.nor[i]} ${c.nor[i + 1]} ${c.nor[i + 2]}\n`;
  obj += 'usemtl CrateMat\n';
  for (let i = 0; i < c.idx.length; i += 3) obj += `f ${[0, 1, 2].map((k) => { const v = c.idx[i + k] + 1; return `${v}/${v}/${v}`; }).join(' ')}\n`;
  fs.writeFileSync(path.join(out, 'crate.obj'), obj);
  fs.writeFileSync(path.join(out, 'crate.mtl'), 'newmtl CrateMat\nKd 1.0 1.0 1.0\nNs 50\nd 1.0\nmap_Kd crate-checker.png\n');
  fs.writeFileSync(path.join(out, 'crate-checker.png'), tex);

  // STL: a 20 x 20 x 40 mm block standing on Z (typical CAD export).
  const s = cube(20, 20, 40, [0, 0, 20]);
  let stl = 'solid block\n';
  const tri = [];
  for (let i = 0; i < s.idx.length; i += 3) {
    const v = [0, 1, 2].map((k) => [s.pos[s.idx[i + k] * 3], s.pos[s.idx[i + k] * 3 + 1], s.pos[s.idx[i + k] * 3 + 2]]);
    const n = [s.nor[s.idx[i] * 3], s.nor[s.idx[i] * 3 + 1], s.nor[s.idx[i] * 3 + 2]];
    tri.push([n, v]);
    stl += ` facet normal ${n.join(' ')}\n  outer loop\n${v.map((p) => `   vertex ${p.join(' ')}\n`).join('')}  endloop\n endfacet\n`;
  }
  stl += 'endsolid block\n';
  fs.writeFileSync(path.join(out, 'block-zup-mm.stl'), stl);
  const bin = Buffer.alloc(84 + tri.length * 50);
  bin.write('three-ws-3d-toolkit fixture binary STL (CC0)', 0, 'latin1');
  bin.writeUInt32LE(tri.length, 80);
  tri.forEach(([n, v], t) => {
    const o = 84 + t * 50;
    [...n, ...v.flat()].forEach((f, k) => bin.writeFloatLE(f, o + k * 4));
  });
  fs.writeFileSync(path.join(out, 'block-zup-mm-binary.stl'), bin);

  // PLY mesh with vertex colors (a cube, colors by position).
  const p = cube(1, 1, 1, [0, 0.5, 0]);
  const nv = p.pos.length / 3;
  let ply = `ply\nformat ascii 1.0\ncomment three-ws-3d-toolkit fixture (CC0)\nelement vertex ${nv}\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nelement face ${p.idx.length / 3}\nproperty list uchar int vertex_indices\nend_header\n`;
  for (let i = 0; i < nv; i++) {
    const [x, y, z] = [p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]];
    ply += `${x} ${y} ${z} ${Math.round((x + 0.5) * 255)} ${Math.round(y * 255)} ${Math.round((z + 0.5) * 255)}\n`;
  }
  for (let i = 0; i < p.idx.length; i += 3) ply += `3 ${p.idx[i]} ${p.idx[i + 1]} ${p.idx[i + 2]}\n`;
  fs.writeFileSync(path.join(out, 'colored-cube.ply'), ply);

  // PLY point cloud: a sphere of 2000 points.
  let pts = 'ply\nformat ascii 1.0\ncomment three-ws-3d-toolkit fixture (CC0)\nelement vertex 2000\nproperty float x\nproperty float y\nproperty float z\nend_header\n';
  for (let i = 0; i < 2000; i++) {
    const t = Math.acos(1 - (2 * (i + 0.5)) / 2000);
    const ph = Math.PI * (1 + Math.sqrt(5)) * i;
    pts += `${(Math.sin(t) * Math.cos(ph) * 0.5).toFixed(5)} ${(Math.cos(t) * 0.5 + 0.5).toFixed(5)} ${(Math.sin(t) * Math.sin(ph) * 0.5).toFixed(5)}\n`;
  }
  fs.writeFileSync(path.join(out, 'points.ply'), pts);
  console.log('wrote crate.obj/.mtl, block-zup-mm*.stl, colored-cube.ply, points.ply');
}
// 11. An HTML page saved as .glb (what a dev server SPA fallback returns for a missing model).
fs.writeFileSync(path.join(out, 'html-as-glb.glb'), '<!doctype html><html><head><title>Vite App</title></head><body><div id="app"></div></body></html>\n');
console.log('wrote html-as-glb.glb');
