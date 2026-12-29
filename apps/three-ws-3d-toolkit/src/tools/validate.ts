import { createRequire } from 'node:module';
import { ToolError } from '../config.js';
import type { ModelSource } from '../io/source.js';

const require = createRequire(import.meta.url);

interface ValidatorMessage {
  code: string;
  message: string;
  severity: number;
  pointer?: string;
  offset?: number;
}
interface ValidatorReport {
  validatorVersion?: string;
  mimeType?: string;
  issues: { numErrors: number; numWarnings: number; numInfos: number; numHints: number; messages: ValidatorMessage[]; truncated: boolean };
  info?: Record<string, unknown>;
}
interface Validator {
  validateBytes(data: Uint8Array, opts: Record<string, unknown>): Promise<ValidatorReport>;
  version(): string;
}

let validator: Validator | null = null;
function getValidator(): Validator {
  validator ??= require('gltf-validator') as Validator;
  return validator;
}

/** Plain-language fixes for the codes people actually hit. Keys are Khronos validator issue codes. */
export const FIX_HINTS: Record<string, string> = {
  IO_ERROR: 'A referenced file could not be read. Check that every .bin and texture path in the .gltf exists next to it, or pack everything into one GLB.',
  ACCESSOR_INDEX_OOB: 'An index points at a vertex that does not exist. The exporter wrote broken indices; re-export, or re-index with gltf-transform weld.',
  ACCESSOR_MIN_MISMATCH: 'accessor.min does not match the data. Harmless for most viewers, but some (and the validator) reject it. Re-export, or run any glTF-Transform write, which recomputes bounds.',
  ACCESSOR_MAX_MISMATCH: 'accessor.max does not match the data. Re-export, or run any glTF-Transform write, which recomputes bounds.',
  ACCESSOR_ELEMENT_OUT_OF_MIN_BOUND: 'Data falls outside accessor.min. Bounds are wrong; frustum culling may hide the mesh. Re-export or rewrite with glTF-Transform.',
  ACCESSOR_ELEMENT_OUT_OF_MAX_BOUND: 'Data falls outside accessor.max. Bounds are wrong; frustum culling may hide the mesh. Re-export or rewrite with glTF-Transform.',
  ACCESSOR_INVALID_FLOAT: 'The geometry contains NaN or Infinity. three.js bounding spheres become NaN and the mesh disappears. Fix the source mesh (often a zero-area face or a broken modifier).',
  ACCESSOR_NON_UNIT: 'Normals or tangents are not unit length. Lighting will look wrong. Recompute normals in the DCC tool, or normalize them.',
  ACCESSOR_ANIMATION_SAMPLER_OUTPUT_NON_NORMALIZED_QUATERNION: 'Rotation keyframes are not unit quaternions. Re-export the animation, or resample with gltf-transform resample.',
  ACCESSOR_TOTAL_OFFSET_ALIGNMENT: 'Accessor data is not aligned. Strict loaders reject it. Rewrite the file with glTF-Transform, which re-aligns buffers.',
  ACCESSOR_INDEX_TRIANGLE_DEGENERATE: 'Some triangles have zero area. Harmless to render, wasteful; gltf-transform weld + prune can remove them.',
  BUFFER_VIEW_TOO_LONG: 'A bufferView runs past the end of its buffer: the .bin is truncated or the wrong .bin is next to the .gltf. Re-export.',
  BUFFER_MISSING_GLB_DATA: 'The GLB has no binary chunk but the JSON expects one. The file is truncated; re-export.',
  BUFFER_VIEW_TOO_BIG_BYTE_STRIDE: 'byteStride is larger than the bufferView. Re-export.',
  GLB_LENGTH_MISMATCH: 'The GLB header length does not match the file size: the download or upload was truncated or modified (for example by a text-mode transfer).',
  GLB_INVALID_MAGIC: 'Not a GLB file. If it starts with "<", a server returned an HTML page in place of the model.',
  GLB_UNEXPECTED_END_OF_CHUNK_DATA: 'The GLB is truncated. Download or export it again.',
  IMAGE_UNEXPECTED_EOS: 'A texture file is truncated. Re-export or re-save the image.',
  IMAGE_DATA_INVALID: 'A texture file is corrupt. Re-save it as PNG or JPEG.',
  IMAGE_MIME_TYPE_INVALID: 'The image bytes do not match the declared mimeType (for example a JPEG labeled image/png). Some loaders fail. Fix the mimeType or re-save the image.',
  IMAGE_UNRECOGNIZED_FORMAT: 'A texture is in a format glTF does not allow (for example TGA, BMP, TIFF, DDS). Convert it to PNG, JPEG, or WebP/KTX2 with the matching extension.',
  IMAGE_NON_ENABLED_MIME_TYPE: 'WebP, AVIF or KTX2 textures need their extension (EXT_texture_webp, EXT_texture_avif, KHR_texture_basisu) declared.',
  IMAGE_NPOT_DIMENSIONS: 'Texture size is not a power of two. Fine in WebGL2; resizing to a power of two gives better mipmaps.',
  MESH_PRIMITIVE_GENERATED_TANGENT_SPACE: 'Normal map without tangents: three.js derives them in the shader, which is fine for most models. Export tangents if the normal map looks wrong on mirrored UVs.',
  MESH_PRIMITIVE_TOO_FEW_TEXCOORDS: 'A material uses a texture but the mesh has no UVs for it, so the texture cannot map. Unwrap UVs in the DCC tool, or remove the texture.',
  MESH_PRIMITIVE_NO_POSITION: 'A primitive has no POSITION attribute and cannot render. Remove it or re-export.',
  MESH_PRIMITIVE_INCOMPATIBLE_MODE: 'The vertex/index count does not match the draw mode (for example triangles not divisible by 3). Re-export.',
  MESH_PRIMITIVE_JOINTS_WEIGHTS_MISMATCH: 'Skinning data is inconsistent (JOINTS and WEIGHTS counts differ). Re-export the rig.',
  NODE_EMPTY: 'An empty node (no mesh, camera, light or children). Harmless; gltf-transform prune removes it.',
  NODE_LOOP: 'The node hierarchy has a cycle. Loaders will hang or crash. Re-export.',
  NODE_MATRIX_NON_TRS: 'A node matrix cannot be split into translation/rotation/scale (it has shear). Animation and some loaders break. Apply transforms in the DCC tool.',
  NODE_SKINNED_MESH_NON_ROOT: 'A skinned mesh is nested under transformed parents; those transforms are ignored by spec and the mesh may render offset. Move it to the scene root.',
  NODE_SKINNED_MESH_LOCAL_TRANSFORMS: 'Transforms on a skinned-mesh node are ignored by spec. Apply them in the DCC tool.',
  ROTATION_NON_UNIT: 'A node rotation is not a unit quaternion. Normalize it or re-export.',
  SCENE_NON_ROOT_NODE: 'A scene lists a node that is also a child of another node. Re-export.',
  TEXTURE_INVALID_IMAGE_MIME_TYPE: 'A texture source has a mimeType glTF does not allow. Use PNG/JPEG, or WebP/KTX2/AVIF with their extensions.',
  UNDECLARED_EXTENSION: 'An extension is used but not listed in extensionsUsed. Add it, or rewrite with glTF-Transform, which fixes the lists.',
  UNSUPPORTED_EXTENSION: 'The validator cannot check this extension. Not an error by itself; check that three.js supports it (inspect_model lists unsupported required extensions).',
  UNUSED_OBJECT: 'An object is never referenced. Harmless; gltf-transform prune removes it and shrinks the file.',
  URI_GLB: 'A GLB references external files. Usually a mistake; pack everything into the GLB so it is one self-contained file.',
  DATA_URI_GLB: 'A GLB stores data in a base64 data: URI, which is ~33% larger and slower. Move it into the binary chunk (rewrite with glTF-Transform).',
  VALUE_NOT_IN_LIST: 'A property has a value the spec does not allow. Check the pointer; usually an exporter bug.',
  MATERIAL_ALPHA_CUTOFF_INVALID_MODE: 'alphaCutoff only applies with alphaMode MASK. Set alphaMode to MASK or remove alphaCutoff.',
  KHR_TEXTURE_BASISU_IMAGE_NOT_SUPPORTED: 'A KTX2 texture uses a format KHR_texture_basisu does not allow. Re-encode with toktx/KTX-Software as UASTC or ETC1S.',
};

const SEVERITY = ['error', 'warning', 'info', 'hint'] as const;

export interface ValidationResult {
  validatorVersion: string;
  valid: boolean;
  counts: { errors: number; warnings: number; infos: number; hints: number };
  truncated: boolean;
  groups: Record<(typeof SEVERITY)[number], Array<{ code: string; count: number; message: string; pointers: string[]; hint: string | null }>>;
  info: Record<string, unknown> | null;
}

/** Run the official Khronos glTF-Validator on a glTF/GLB source. External resources go through the sandbox. */
export async function validateSource(src: ModelSource, opts: { maxIssues?: number } = {}): Promise<ValidationResult> {
  if (src.format !== 'glb' && src.format !== 'gltf') {
    throw new ToolError(
      `The Khronos glTF-Validator checks glTF and GLB only, not ${src.format.toUpperCase()}. Use convert_model to make a GLB first, then validate that.`,
      'unsupported_format',
    );
  }
  const v = getValidator();
  const report = await v.validateBytes(src.bytes, {
    uri: src.name,
    format: src.format,
    maxIssues: opts.maxIssues ?? 500,
    writeTimestamp: false,
    externalResourceFunction: (uri: string) => src.resolveUri(uri),
  });
  const groups: ValidationResult['groups'] = { error: [], warning: [], info: [], hint: [] };
  const byKey = new Map<string, ValidationResult['groups']['error'][number]>();
  for (const m of report.issues.messages) {
    const sev = SEVERITY[m.severity] ?? 'info';
    const key = `${sev}:${m.code}`;
    let g = byKey.get(key);
    if (!g) {
      g = { code: m.code, count: 0, message: m.message, pointers: [], hint: FIX_HINTS[m.code] ?? null };
      byKey.set(key, g);
      groups[sev].push(g);
    }
    g.count++;
    const where = m.pointer ?? (m.offset !== undefined ? `byte ${m.offset}` : null);
    if (where && g.pointers.length < 8) g.pointers.push(where);
  }
  for (const s of SEVERITY) groups[s].sort((a, b) => b.count - a.count);
  const info = report.info ?? null;
  if (info) {
    delete (info as Record<string, unknown>).resources;
  }
  return {
    validatorVersion: report.validatorVersion ?? v.version(),
    valid: report.issues.numErrors === 0,
    counts: { errors: report.issues.numErrors, warnings: report.issues.numWarnings, infos: report.issues.numInfos, hints: report.issues.numHints },
    truncated: report.issues.truncated,
    groups,
    info,
  };
}

export function summarizeValidation(r: ValidationResult, display: string): string {
  const L: string[] = [];
  L.push(
    `${r.valid ? 'VALID' : 'INVALID'}: ${display} — ${r.counts.errors} errors, ${r.counts.warnings} warnings, ${r.counts.infos} infos, ${r.counts.hints} hints (Khronos glTF-Validator ${r.validatorVersion})${r.truncated ? ' [issue list truncated]' : ''}`,
  );
  for (const sev of SEVERITY) {
    const list = r.groups[sev];
    if (!list.length) continue;
    L.push('', `${sev.toUpperCase()}S:`);
    for (const g of list.slice(0, 25)) {
      L.push(`- ${g.code} ×${g.count}: ${g.message}${g.pointers.length ? ` (at ${g.pointers.slice(0, 3).join(', ')}${g.pointers.length > 3 ? ', …' : ''})` : ''}`);
      if (g.hint) L.push(`  Fix: ${g.hint}`);
    }
    if (list.length > 25) L.push(`- … ${list.length - 25} more ${sev} codes`);
  }
  return L.join('\n');
}
