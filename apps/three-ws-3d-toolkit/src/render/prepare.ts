import type { LoadedModel } from '../io/model.js';
import { getIO } from '../io/gltf.js';
import type { BrowserModel } from './session.js';

/** What to hand the browser for a loaded model: the original glTF (exact bytes, sandboxed resources) or a converted GLB. */
export async function browserModelFor(model: LoadedModel): Promise<BrowserModel> {
  if (model.gltf) return { kind: 'source', source: model.source };
  const io = await getIO();
  const bytes = await io.writeBinary(model.doc);
  return { kind: 'bytes', name: model.source.name.replace(/\.\w+$/, '') + '.glb', bytes };
}
