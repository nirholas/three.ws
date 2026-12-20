import path from 'node:path';
import { Format } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { ToolError, fmtFileSize } from '../config.js';
import type { Units } from '../io/convert.js';
import { getIO } from '../io/gltf.js';
import { loadModel } from '../io/model.js';
import { openSource } from '../io/source.js';
import { analyze } from './analyze.js';
import type { ToolEnv, ToolOutput } from './types.js';

export interface ConvertArgs {
  model: string;
  to: 'glb' | 'gltf';
  output?: string;
  overwrite?: boolean;
  source_units?: Units;
  source_up?: 'y' | 'z';
}

function safeResourceName(uri: string): string {
  const clean = uri.replace(/\\/g, '/');
  if (clean.startsWith('/') || clean.split('/').some((p) => p === '..' || p === '') || /^[a-z]+:/i.test(clean)) {
    throw new ToolError(`Refusing to write a resource with an unsafe name: ${uri}`, 'bad_uri');
  }
  return clean;
}

export async function convertModelTool(env: ToolEnv, args: ConvertArgs): Promise<ToolOutput> {
  const L = env.config.limits;
  const src = await openSource(args.model, env);
  if ((args.source_units || args.source_up) && (src.format === 'glb' || src.format === 'gltf')) {
    throw new ToolError('source_units and source_up apply to OBJ/STL/PLY. glTF is meters and Y-up by definition; use optimize_model or your DCC tool to rescale a glTF.', 'bad_input');
  }
  const model = await loadModel(src, L, { sourceUnits: args.source_units, sourceUp: args.source_up });
  if (model.gltf?.missing.length) {
    throw new ToolError(`Cannot convert: ${model.gltf.missing.map((m) => `${m.kind} "${m.uri}" is missing`).join('; ')}. Fix the paths first so the output is complete.`, 'missing_resource');
  }
  const io = await getIO();
  const stats = analyze(model, { treeLimit: 0, topologyMaxTriangles: 0 });
  const base = src.name.replace(/\.[^.]+$/, '') || 'model';
  const notes = model.notes.filter((n) => !n.startsWith('Converted from'));
  // Draco is decoded (in a separate process) when the model loads; keep the output compressed
  // like the input instead of silently writing raw geometry.
  if (model.facts.extensionsUsed.includes('KHR_draco_mesh_compression')) {
    model.doc.createExtension(KHRDracoMeshCompression).setRequired(true);
    notes.push('The input used Draco compression; the output is Draco-compressed again (re-encoded).');
  }

  if (args.to === 'glb') {
    const bytes = await io.writeBinary(model.doc);
    const summary = `${src.display} (${src.format.toUpperCase()}, ${fmtFileSize(stats.bytes.total)}) → GLB, ${fmtFileSize(bytes.byteLength)}. ${stats.counts.triangles.toLocaleString('en-US')} triangles, ${stats.counts.materials} materials, ${stats.counts.textures} textures.`;
    if (!env.workspace) {
      return {
        text: `${summary}\nThe GLB is attached below (on the hosted server: a download link).${notes.length ? `\nNotes:\n- ${notes.join('\n- ')}` : ''}`,
        blobs: [{ uri: `file:///${base}.glb`, mimeType: 'model/gltf-binary', data: Buffer.from(bytes) }],
        data: { bytes: bytes.byteLength },
      };
    }
    const outRel = args.output ?? path.join((src.absPath ? path.dirname(env.workspace.rel(src.absPath)) : '.'), `${base}.glb`);
    if (src.absPath && path.resolve(env.workspace.root, outRel) === src.absPath && !args.overwrite) {
      throw new ToolError('Output would replace the input. Pass a different output, or overwrite: true.', 'exists');
    }
    const target = await env.workspace.resolveOutput(outRel, { overwrite: args.overwrite });
    if (env.signal?.aborted) throw new ToolError('Cancelled.', 'cancelled');
    await env.workspace.writeFile(target, bytes);
    return {
      text: `${summary}\nWrote ${env.workspace.rel(target)}.${notes.length ? `\nNotes:\n- ${notes.join('\n- ')}` : ''}`,
      data: { output: env.workspace.rel(target), bytes: bytes.byteLength },
    };
  }

  // GLB/other → .gltf + .bin + textures
  if (!env.workspace) throw new ToolError('Converting to multi-file .gltf needs a workspace to write into; the hosted server only returns single-file GLB.', 'remote_no_files');
  const outRel = args.output ?? path.join((src.absPath ? path.dirname(env.workspace.rel(src.absPath)) : '.'), `${base}.gltf`);
  if (!outRel.toLowerCase().endsWith('.gltf')) throw new ToolError('output must end in .gltf when to is "gltf".', 'bad_input');
  const gltfName = path.basename(outRel, '.gltf');
  // Name textures predictably: <base>_<index>.<ext> unless they already have a safe URI.
  model.doc.getRoot().listTextures().forEach((t, i) => {
    const ext = t.getMimeType() === 'image/jpeg' ? 'jpg' : (t.getMimeType().split('/')[1] ?? 'bin');
    const cur = t.getURI();
    let ok: boolean;
    try {
      ok = !!cur && !cur.startsWith('data:') && !!safeResourceName(cur);
    } catch {
      ok = false;
    }
    if (!ok) t.setURI(`${gltfName}_${i}.${ext}`);
  });
  const { json, resources } = await io.writeJSON(model.doc, { format: Format.GLTF, basename: gltfName });
  const target = await env.workspace.resolveOutput(outRel, { overwrite: args.overwrite });
  const dir = path.dirname(target);
  // Resolve (and check) every output path before writing any, so a conflict cannot leave half a set.
  const planned: Array<[string, Uint8Array]> = [];
  for (const [uri, data] of Object.entries(resources)) {
    const name = safeResourceName(decodeURIComponent(uri));
    planned.push([await env.workspace.resolveOutput(path.join(dir, name), { overwrite: args.overwrite }), data]);
  }
  if (env.signal?.aborted) throw new ToolError('Cancelled.', 'cancelled');
  const written: string[] = [];
  for (const [t, data] of planned) {
    await env.workspace.writeFile(t, data);
    written.push(env.workspace.rel(t));
  }
  await env.workspace.writeFile(target, new TextEncoder().encode(JSON.stringify(json, null, 2)));
  written.unshift(env.workspace.rel(target));
  return {
    text: `${src.display} → .gltf with ${written.length - 1} external file(s):\n- ${written.join('\n- ')}${notes.length ? `\nNotes:\n- ${notes.join('\n- ')}` : ''}`,
    data: { files: written },
  };
}
