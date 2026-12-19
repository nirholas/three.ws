import type { Document } from '@gltf-transform/core';
import type { Limits } from '../config.js';
import { meshToDocument, type MeshConvertOptions } from './convert.js';
import { loadGltf, rawFacts, toDocument, type LoadedGltf } from './gltf.js';
import type { ModelSource } from './source.js';

export interface LoadedModel {
  source: ModelSource;
  doc: Document;
  /** Present for glb/gltf inputs. */
  gltf: LoadedGltf | null;
  facts: ReturnType<typeof rawFacts>;
  notes: string[];
}

export async function loadModel(src: ModelSource, limits: Limits, opts: MeshConvertOptions = {}): Promise<LoadedModel> {
  if (src.format === 'glb' || src.format === 'gltf') {
    const gltf = await loadGltf(src, limits);
    const doc = await toDocument(gltf, limits, src.signal);
    const notes = gltf.missing.map((m) => `Missing ${m.kind} ${m.index} "${m.uri}": ${m.reason}`);
    return { source: src, doc, gltf, facts: rawFacts(gltf.json), notes };
  }
  const { doc, notes } = await meshToDocument(src, { ...opts, limits });
  return {
    source: src,
    doc,
    gltf: null,
    facts: { generator: null, copyright: null, assetExtras: null, extensionsUsed: [], extensionsRequired: [] },
    notes: [`Converted from ${src.format.toUpperCase()} for analysis.`, ...notes],
  };
}
