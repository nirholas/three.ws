#!/usr/bin/env node
// Get a three.ws avatar ready to be a mov2rig actor.
//
// Three things about a downloaded avatar stop that pipeline. It is compressed
// with meshopt, which Blender's importer refuses ("Extension
// EXT_meshopt_compression is not available"). It may carry idle clips of its
// own, and its facial blendshapes come out of Blender as one more clip per face
// mesh; the viewer refuses both ("Bake exactly one motion clip into each GLB").
// This writes the same model, skeleton and textures without them. Keep the
// original file: the copy cannot make facial expressions.
//
//   npm install @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer
//   node prepare-avatar.mjs in.glb out.glb

import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , input, output] = process.argv;
if (!input || !output) {
	console.error('Usage: node prepare-avatar.mjs in.glb out.glb');
	process.exit(2);
}

// Packages resolve from the folder this is run in, so the skill folder itself
// never needs a node_modules.
const here = createRequire(join(process.cwd(), 'package.json'));
const load = async (name) => {
	try {
		return await import(pathToFileURL(here.resolve(name)).href);
	} catch {
		console.error(`Missing package ${name}. Run the npm install line at the top of this script first.`);
		process.exit(1);
	}
};

const { NodeIO } = await load('@gltf-transform/core');
const { ALL_EXTENSIONS } = await load('@gltf-transform/extensions');
const { dequantize, prune } = await load('@gltf-transform/functions');
const { MeshoptDecoder } = await load('meshoptimizer');

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(input);
// The default leaves JOINTS_n alone, which have to stay whole numbers.
await doc.transform(dequantize());
for (const ext of doc.getRoot().listExtensionsUsed()) {
	if (['EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_mesh_quantization'].includes(ext.extensionName)) ext.dispose();
}
const clips = doc.getRoot().listAnimations();
for (const clip of clips) {
	clip.listChannels().forEach((c) => c.dispose());
	clip.listSamplers().forEach((c) => c.dispose());
	clip.dispose();
}
for (const mesh of doc.getRoot().listMeshes()) {
	for (const part of mesh.listPrimitives()) part.listTargets().forEach((t) => part.removeTarget(t));
	mesh.setWeights([]);
	const { targetNames, ...extras } = mesh.getExtras();
	mesh.setExtras(extras);
}
for (const node of doc.getRoot().listNodes()) node.setWeights([]);
await doc.transform(prune({ keepLeaves: true, keepAttributes: true }));
await io.write(output, doc);
const skins = doc.getRoot().listSkins();
const joints = skins.reduce((n, skin) => Math.max(n, skin.listJoints().length), 0);
console.log(`${output}: ${joints} joints, ${clips.length} old clip(s) removed`);
if (!joints) {
	console.error('This model has no skeleton. Rig it first, for example with the rig-a-model skill.');
	process.exit(1);
}
// mov2rig writes metres straight onto the bones, so a rig authored in
// centimetres and shrunk by its armature comes out a hundred times too small.
const scale = skins[0].listJoints()[0].getWorldScale()[0];
if (scale < 0.5 || scale > 2) {
	console.error(
		`This rig is scaled by ${scale.toFixed(3)} at its armature, so mov2rig would draw it at the wrong size. Apply the armature scale in Blender first, or use https://three.ws/video-to-motion, which handles it.`,
	);
	process.exit(1);
}
