// Decodes a Draco-compressed glTF in a separate process and sends back an uncompressed GLB.
// Draco streams carry their own vertex and face counts, which the JSON cannot bound; decoding
// here means a decompression bomb can only exhaust this short-lived process (it is killed on
// timeout, and the OS/OOM killer picks it before the server), never the MCP server itself.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import draco3d from 'draco3dgltf';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

process.on('message', async (msg) => {
  try {
    await MeshoptDecoder.ready;
    await MeshoptEncoder.ready;
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
      'draco3d.decoder': await draco3d.createDecoderModule(),
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });
    const doc = await io.readJSON({ json: msg.json, resources: msg.resources });
    let total = 0;
    for (const a of doc.getRoot().listAccessors()) total += a.getByteLength();
    if (total > msg.maxDecodedBytes) {
      process.send({ error: `Draco data decodes to ${total} bytes, over the ${msg.maxDecodedBytes}-byte limit (decompression bomb guard).`, code: 'too_large' });
      return;
    }
    doc.getRoot().listExtensionsUsed().find((e) => e.extensionName === 'KHR_draco_mesh_compression')?.dispose();
    const glb = await io.writeBinary(doc);
    process.send({ glb, decodedBytes: total });
  } catch (e) {
    process.send({ error: `Could not decode the Draco-compressed geometry: ${e && e.message ? e.message : e}`, code: 'parse_failed' });
  }
});
