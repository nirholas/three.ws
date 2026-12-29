import { Document, Logger, type Material, type Primitive, type Texture } from '@gltf-transform/core';
import { weld } from '@gltf-transform/functions';
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { ToolError, type Limits } from '../config.js';
import { checkedImagePixels, sniffImageMime } from './images.js';
import type { ModelSource } from './source.js';

export type Units = 'm' | 'cm' | 'mm' | 'in' | 'ft';
export const UNIT_TO_METERS: Record<Units, number> = { m: 1, cm: 0.01, mm: 0.001, in: 0.0254, ft: 0.3048 };

export interface MeshConvertOptions {
  /** Units the source file is in. STL from CAD is usually mm; OBJ/PLY are usually m. Default m. */
  sourceUnits?: Units;
  /** Up axis of the source. CAD and 3D printing tools are usually Z-up; glTF is Y-up. Default y. */
  sourceUp?: 'y' | 'z';
  /** Limits on referenced images and on the number of parts in an OBJ (set by loadModel). */
  limits?: Pick<Limits, 'maxTexturePixels' | 'maxTotalTexturePixels' | 'maxObjects'>;
}

/** A file the model references that could not be read (same shape as glTF's missing list). */
export interface MissingResource {
  uri: string;
  kind: 'image' | 'buffer' | 'material library';
  index: number;
  reason: string;
}

export interface MeshConvertResult {
  doc: Document;
  notes: string[];
  missing: MissingResource[];
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

function bakeTransform(arr: Float32Array, scale: number, zUp: boolean, isNormal: boolean): Float32Array<ArrayBuffer> {
  const out = new Float32Array(arr.length);
  const s = isNormal ? 1 : scale;
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i] * s;
    const y = arr[i + 1] * s;
    const z = arr[i + 2] * s;
    if (zUp) {
      // Z-up to Y-up: rotate -90 degrees about X. (x, y, z) -> (x, z, -y)
      out[i] = x;
      out[i + 1] = z;
      out[i + 2] = -y;
    } else {
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
    }
  }
  return out;
}

class Builder {
  readonly doc = new Document().setLogger(new Logger(Logger.Verbosity.WARN));
  readonly buffer = this.doc.createBuffer();
  readonly scene = this.doc.createScene('Scene');
  private textures = new Map<string, Texture>();
  private defaultMaterial: Material | null = null;
  constructor(
    readonly scale: number,
    readonly zUp: boolean,
  ) {
    this.doc.getRoot().setDefaultScene(this.scene);
    this.doc.getRoot().getAsset().generator = 'three-ws-3d-toolkit';
  }

  getDefaultMaterial(): Material {
    if (!this.defaultMaterial) {
      this.defaultMaterial = this.doc.createMaterial('Default').setBaseColorFactor([0.8, 0.8, 0.8, 1]).setMetallicFactor(0).setRoughnessFactor(0.6);
    }
    return this.defaultMaterial;
  }

  texture(key: string, bytes: Uint8Array): Texture {
    let t = this.textures.get(key);
    if (!t) {
      const mime = sniffImageMime(bytes) ?? 'image/png';
      t = this.doc.createTexture(key).setImage(bytes).setMimeType(mime).setURI(key.replace(/[^\w.-]+/g, '_'));
      this.textures.set(key, t);
    }
    return t;
  }

  primitive(geom: THREE.BufferGeometry, range: { start: number; count: number } | null, mode: number, material: Material): Primitive {
    const doc = this.doc;
    const prim = doc.createPrimitive().setMode(mode as 4).setMaterial(material);
    const index = geom.getIndex();
    const attrs: Array<[string, string, number]> = [
      ['position', 'POSITION', 3],
      ['normal', 'NORMAL', 3],
      ['uv', 'TEXCOORD_0', 2],
      ['color', 'COLOR_0', 3],
    ];
    if (index && range) {
      // Indexed geometry with groups: slice the index range, keep the shared vertex arrays.
      const idx = index.array.slice(range.start, range.start + range.count);
      prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(this.buffer));
    } else if (index) {
      prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(index.array)).setBuffer(this.buffer));
    }
    for (const [name, semantic, size] of attrs) {
      const a = geom.getAttribute(name) as THREE.BufferAttribute | undefined;
      if (!a) continue;
      // Copy only this group's vertices: a file can have as many groups as triangles.
      const own = !index && range ? a.array.subarray(range.start * a.itemSize, (range.start + range.count) * a.itemSize) : a.array;
      let data = new Float32Array(own as ArrayLike<number>);
      if (a.itemSize !== size) {
        // e.g. RGBA colors: keep the first `size` components.
        const n = Math.floor(own.length / a.itemSize);
        const out = new Float32Array(n * size);
        for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) out[i * size + c] = (own as ArrayLike<number>)[i * a.itemSize + c];
        data = out;
      }
      if (name === 'position') data = bakeTransform(data, this.scale, this.zUp, false);
      if (name === 'normal') data = bakeTransform(data, 1, this.zUp, true);
      if (name === 'uv') {
        // three.js loaders flip nothing for OBJ; glTF UV origin is top-left, OBJ is bottom-left.
        for (let i = 1; i < data.length; i += 2) data[i] = 1 - data[i];
      }
      prim.setAttribute(semantic, doc.createAccessor().setType(size === 2 ? 'VEC2' : 'VEC3').setArray(data).setBuffer(this.buffer));
    }
    return prim;
  }
}

/** MTLLoader parses only the color keys (Ka, Kd, Ks, Ke); every other value is still the text from the file. */
function mtlNumber(value: unknown): number | null {
  const n = parseFloat(String(value));
  return Number.isFinite(n) ? n : null;
}

async function objMaterials(src: ModelSource, text: string, b: Builder, notes: string[], missing: MissingResource[], limits?: MeshConvertOptions['limits']): Promise<Map<string, Material>> {
  let totalPx = 0;
  const out = new Map<string, Material>();
  // [ \t], not \s: \s also matches line ends, and a long run of blank lines would be scanned again from each one.
  // Each library is read once, however often the file names it (some exporters repeat mtllib per object).
  const libs = new Set([...text.matchAll(/^[ \t]*mtllib[ \t]+(.+)$/gm)].map((m) => m[1].trim()).filter(Boolean));
  let count = 0;
  for (const lib of libs) {
    let mtlText: string;
    try {
      mtlText = Buffer.from(await src.resolveUri(lib)).toString('utf8');
    } catch (e) {
      notes.push(`Material library ${lib} could not be read (${(e as Error).message}); using a default grey material.`);
      missing.push({ uri: lib, kind: 'material library', index: missing.length, reason: (e as Error).message });
      continue;
    }
    const creator = new MTLLoader().parse(mtlText, '');
    const infos = creator.materialsInfo as Record<string, Record<string, unknown>>;
    count += Object.keys(infos).length;
    if (limits && count > limits.maxObjects) {
      throw new ToolError(`OBJ material libraries hold ${count} materials, over the limit of ${limits.maxObjects}.`, 'too_many_objects');
    }
    for (const [name, info] of Object.entries(infos)) {
      const m = b.doc.createMaterial(name).setMetallicFactor(0);
      const kd = info.kd as number[] | undefined;
      const d = mtlNumber(info.d);
      const tr = mtlNumber(info.tr);
      const alpha = Math.min(1, Math.max(0, d ?? 1 - (tr ?? 0)));
      const base: [number, number, number, number] = kd ? [srgbToLinear(kd[0]), srgbToLinear(kd[1]), srgbToLinear(kd[2]), alpha] : [0.8, 0.8, 0.8, alpha];
      m.setBaseColorFactor(base);
      if (alpha < 1) m.setAlphaMode('BLEND');
      const ns = mtlNumber(info.ns);
      m.setRoughnessFactor(ns === null ? 0.6 : Math.min(1, Math.max(0.05, Math.sqrt(2 / (Math.max(0, ns) + 2)))));
      const ke = info.ke as number[] | undefined;
      if (ke && (ke[0] || ke[1] || ke[2])) m.setEmissiveFactor([srgbToLinear(ke[0]), srgbToLinear(ke[1]), srgbToLinear(ke[2])]);
      const mapKd = typeof info.map_kd === 'string' ? (info.map_kd as string).split(/\s+/).pop()! : null;
      if (mapKd) {
        try {
          const img = await src.resolveUri(relativeTo(lib, mapKd));
          if (limits) {
            totalPx += checkedImagePixels(img, `Texture ${mapKd}`, limits.maxTexturePixels);
            if (totalPx > limits.maxTotalTexturePixels) throw new ToolError(`Textures total more than ${limits.maxTotalTexturePixels} pixels.`, 'too_large');
          }
          m.setBaseColorTexture(b.texture(mapKd, img));
          if (kd) m.setBaseColorFactor([1, 1, 1, alpha]);
        } catch (e) {
          notes.push(`Texture ${mapKd} for material ${name} could not be read (${(e as Error).message}).`);
          // Several materials often share one texture: list each file once.
          const uri = relativeTo(lib, mapKd);
          if (!missing.some((m) => m.uri === uri)) missing.push({ uri, kind: 'image', index: missing.length, reason: (e as Error).message });
        }
      }
      if (info.map_bump || info.bump) notes.push(`Material ${name} has a bump map; OBJ bump maps are height maps and are not converted to glTF normal maps.`);
      out.set(name, m);
    }
  }
  return out;
}

function relativeTo(base: string, rel: string): string {
  if (/^[a-z]+:/i.test(rel) || rel.startsWith('/')) return rel;
  const dir = base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : '';
  return dir + rel.replace(/\\/g, '/');
}

/**
 * STLLoader looks for the end of every "solid" and "facet" by scanning ahead, so text that opens many
 * without closing them takes quadratic time. No real file does that: refuse it before parsing.
 */
function checkStlText(bytes: Uint8Array): void {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length >= 84 && 84 + buf.readUInt32LE(80) * 50 === buf.length) return; // binary
  const text = buf.toString('latin1');
  for (const word of ['solid', 'facet']) {
    let open = 0;
    for (const m of text.matchAll(new RegExp(`(end)?${word}`, 'g'))) {
      open = m[1] ? 0 : open + 1;
      if (open > 100) throw new Error(`too many "${word}" lines without "end${word}"`);
    }
  }
}

/** Convert an OBJ, STL or PLY source into a glTF Document. */
export async function meshToDocument(src: ModelSource, opts: MeshConvertOptions = {}): Promise<MeshConvertResult> {
  const notes: string[] = [];
  const missing: MissingResource[] = [];
  const scale = UNIT_TO_METERS[opts.sourceUnits ?? 'm'];
  const zUp = opts.sourceUp === 'z';
  const b = new Builder(scale, zUp);
  if (scale !== 1) notes.push(`Scaled from ${opts.sourceUnits} to meters (x${scale}).`);
  if (zUp) notes.push('Rotated from Z-up to glTF Y-up (baked into the vertices).');
  const ab = src.bytes.buffer.slice(src.bytes.byteOffset, src.bytes.byteOffset + src.bytes.byteLength) as ArrayBuffer;

  if (src.format === 'stl') {
    let geom: THREE.BufferGeometry;
    try {
      checkStlText(src.bytes);
      geom = new STLLoader().parse(ab);
    } catch (e) {
      throw new ToolError(`Could not parse STL: ${(e as Error).message}`, 'parse_failed');
    }
    const pos = geom.getAttribute('position');
    if (!pos || pos.count === 0) throw new ToolError('STL has no triangles.', 'parse_failed');
    const mesh = b.doc.createMesh(src.name.replace(/\.\w+$/, ''));
    mesh.addPrimitive(b.primitive(geom, null, 4, b.getDefaultMaterial()));
    b.scene.addChild(b.doc.createNode(mesh.getName()).setMesh(mesh));
    notes.push('STL has no materials or UVs; a neutral grey material was added. STL files carry no units: check the scale (CAD exports are usually millimeters, so pass source_units: "mm").');
  } else if (src.format === 'ply') {
    let geom: THREE.BufferGeometry;
    try {
      geom = new PLYLoader().parse(ab);
    } catch (e) {
      throw new ToolError(`Could not parse PLY: ${(e as Error).message}`, 'parse_failed');
    }
    const pos = geom.getAttribute('position');
    if (!pos || pos.count === 0) throw new ToolError('PLY has no vertices.', 'parse_failed');
    const isPoints = !geom.getIndex();
    const mat = b.getDefaultMaterial();
    if (geom.getAttribute('color')) mat.setBaseColorFactor([1, 1, 1, 1]);
    const mesh = b.doc.createMesh(src.name.replace(/\.\w+$/, ''));
    mesh.addPrimitive(b.primitive(geom, null, isPoints ? 0 : 4, mat));
    b.scene.addChild(b.doc.createNode(mesh.getName()).setMesh(mesh));
    if (isPoints) notes.push('PLY has no faces; converted as a point cloud (glTF POINTS primitive).');
  } else if (src.format === 'obj') {
    // Some exporters start the file with a byte order mark, which would hide a keyword on the first line.
    const text = Buffer.from(src.bytes).toString('utf8').replace(/^\uFEFF/, '');
    const mats = await objMaterials(src, text, b, notes, missing, opts.limits);
    let group: THREE.Group;
    try {
      group = new OBJLoader().parse(text);
    } catch (e) {
      throw new ToolError(`Could not parse OBJ: ${(e as Error).message}`, 'parse_failed');
    }
    // Every object, and every material group in it, becomes a primitive: same limit as for glTF.
    const parts = group.children.reduce((sum, child) => sum + Math.max(1, (child as THREE.Mesh).geometry?.groups.length ?? 0), 0);
    if (opts.limits && parts > opts.limits.maxObjects) {
      throw new ToolError(`OBJ has ${parts} objects and material groups, over the limit of ${opts.limits.maxObjects}.`, 'too_many_objects');
    }
    let n = 0;
    for (const child of group.children) {
      const obj = child as THREE.Mesh | THREE.LineSegments | THREE.Points;
      const geom = obj.geometry as THREE.BufferGeometry;
      if (!geom?.getAttribute('position')?.count) continue;
      const mode = (obj as THREE.Points).isPoints ? 0 : (obj as THREE.LineSegments).isLineSegments ? 1 : 4;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      const mesh = b.doc.createMesh(obj.name || `mesh_${n}`);
      const pick = (m: THREE.Material | undefined): Material => (m && mats.get(m.name)) || b.getDefaultMaterial();
      if (geom.groups.length > 1) {
        for (const g of geom.groups) mesh.addPrimitive(b.primitive(geom, { start: g.start, count: g.count }, mode, pick(materials[g.materialIndex ?? 0])));
      } else {
        mesh.addPrimitive(b.primitive(geom, null, mode, pick(materials[0])));
      }
      b.scene.addChild(b.doc.createNode(mesh.getName()).setMesh(mesh));
      n++;
    }
    if (n === 0) throw new ToolError('OBJ has no geometry.', 'parse_failed');
  } else {
    throw new ToolError(`meshToDocument cannot convert ${src.format}`, 'internal');
  }
  // Generate an index buffer by merging identical vertices (flat-shaded normals stay separate).
  await b.doc.transform(weld());
  return { doc: b.doc, notes, missing };
}
