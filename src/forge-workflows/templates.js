// Forge Workflows: starter templates.
//
// Each template is a complete, runnable graph in the same JSON shape the editor
// saves and exports. Instantiate one with instantiateTemplate(), which gives every
// node and link a fresh id so two copies never collide.

import { WORKFLOW_KIND, WORKFLOW_VERSION, cloneWithFreshIds, defaultParams } from './graph.js';
import { NODE_TYPES } from './node-types.js';

function node(id, type, x, y, params = {}) {
	return { id, type, x, y, params: { ...defaultParams(NODE_TYPES[type]), ...params } };
}

function edge(id, from, fromPort, to, toPort) {
	return { id, from: { node: from, port: fromPort }, to: { node: to, port: toPort } };
}

function workflow(name, nodes, edges) {
	return { kind: WORKFLOW_KIND, version: WORKFLOW_VERSION, name, nodes, edges };
}

export const TEMPLATES = [
	{
		id: 'text-rig-export',
		title: 'Text to rigged character',
		description: 'Write a prompt, generate a model on the free engine, auto-rig it, preview it and download the GLB.',
		needs: 'A prompt',
		build: () =>
			workflow(
				'Text to rigged character',
				[
					node('t_prompt', 'prompt', 40, 120, { text: 'a friendly cartoon robot standing upright, arms at its sides' }),
					node('t_gen', 'generate', 320, 120, { mode: 'text', engine: 'auto', tier: 'draft' }),
					node('t_rig', 'rig', 600, 120),
					node('t_prev', 'preview', 880, 220),
					node('t_exp', 'export', 880, 20, { format: 'glb', filename: 'rigged-character' }),
				],
				[
					edge('t_e1', 't_prompt', 'text', 't_gen', 'prompt'),
					edge('t_e2', 't_gen', 'mesh', 't_rig', 'mesh'),
					edge('t_e3', 't_rig', 'mesh', 't_prev', 'mesh'),
					edge('t_e4', 't_rig', 'mesh', 't_exp', 'mesh'),
				],
			),
	},
	{
		id: 'image-preview',
		title: 'Photo to 3D',
		description: 'Upload one photo, turn it into a textured model and inspect it in the viewer.',
		needs: 'A photo',
		build: () =>
			workflow(
				'Photo to 3D',
				[
					node('i_img', 'image', 40, 120),
					node('i_gen', 'generate', 320, 120, { mode: 'image', engine: 'auto', tier: 'draft' }),
					node('i_prev', 'preview', 600, 120),
				],
				[edge('i_e1', 'i_img', 'image', 'i_gen', 'image'), edge('i_e2', 'i_gen', 'mesh', 'i_prev', 'mesh')],
			),
	},
	{
		id: 'batch-save',
		title: 'Batch photos to library',
		description: 'Drop in several photos. For Each generates a model from every one and saves each to your library.',
		needs: 'Photos and a sign-in',
		build: () =>
			workflow(
				'Batch photos to library',
				[
					node('b_each', 'forEach', 40, 120, { mode: 'image' }),
					node('b_gen', 'generate', 320, 120, { mode: 'image', engine: 'auto', tier: 'draft' }),
					node('b_prev', 'preview', 600, 220),
					node('b_save', 'save', 600, 0, { destination: 'library', name: 'Batch model', visibility: 'unlisted' }),
				],
				[
					edge('b_e1', 'b_each', 'item', 'b_gen', 'image'),
					edge('b_e2', 'b_gen', 'mesh', 'b_prev', 'mesh'),
					edge('b_e3', 'b_gen', 'mesh', 'b_save', 'mesh'),
				],
			),
	},
	{
		id: 'image-gameready',
		title: 'Photo to game asset',
		description: 'Generate from a photo, clean the topology, retopologize and bake for a game engine, then download.',
		needs: 'A photo and $THREE',
		build: () =>
			workflow(
				'Photo to game asset',
				[
					node('g_img', 'image', 40, 120),
					node('g_gen', 'generate', 300, 120, { mode: 'image', engine: 'auto', tier: 'draft' }),
					node('g_rem', 'remesh', 560, 120, { mode: 'triangle', operation: 'full', targetFaces: 50000 }),
					node('g_game', 'gameready', 820, 120, { topology: 'quad', polyBudget: 15000 }),
					node('g_prev', 'preview', 1080, 220),
					node('g_exp', 'export', 1080, 20, { format: 'glb', filename: 'game-asset' }),
				],
				[
					edge('g_e1', 'g_img', 'image', 'g_gen', 'image'),
					edge('g_e2', 'g_gen', 'mesh', 'g_rem', 'mesh'),
					edge('g_e3', 'g_rem', 'mesh', 'g_game', 'mesh'),
					edge('g_e4', 'g_game', 'mesh', 'g_prev', 'mesh'),
					edge('g_e5', 'g_game', 'mesh', 'g_exp', 'mesh'),
				],
			),
	},
	{
		id: 'model-turntable-video',
		title: 'Model to turntable video',
		description: 'Load a GLB (the sample fox, or your own) and render a looping turntable video of it on your device: frame exact, free, and nothing uploaded until you press Save.',
		needs: 'Nothing (swap in your own GLB)',
		build: () =>
			workflow(
				'Model to turntable video',
				[
					node('v_load', 'loadMesh', 40, 120, { url: 'https://three.ws/avatars/fox.glb', name: 'Fox' }),
					node('v_video', 'video', 320, 120, { engine: 'own', move: 'turntable', seconds: 4, aspect: 'wide', filename: 'turntable' }),
				],
				[edge('v_e1', 'v_load', 'mesh', 'v_video', 'mesh')],
			),
	},
	{
		id: 'text-image-model',
		title: 'Words to model, with a tuned reference',
		description: 'Write a prompt, see the reference picture it makes, enlarge it, then turn that exact picture into a 3D model. Change the picture before the model is built by editing or re-running the image steps.',
		needs: 'A prompt and a sign-in',
		build: () =>
			workflow(
				'Words to model, with a tuned reference',
				[
					node('w_prompt', 'prompt', 40, 140, { text: 'a weathered brass lantern with a glass chimney, studio product photo on a plain background' }),
					node('w_img', 'textToImage', 300, 60, { aspect: '1:1', provider: 'auto' }),
					node('w_up', 'upscale', 560, 60, { scale: 2 }),
					node('w_gen', 'generate', 820, 140, { mode: 'image', engine: 'auto', tier: 'draft' }),
					node('w_prev', 'preview', 1080, 140),
				],
				[
					edge('w_e1', 'w_prompt', 'text', 'w_img', 'prompt'),
					edge('w_e2', 'w_img', 'image', 'w_up', 'image'),
					edge('w_e3', 'w_up', 'image', 'w_gen', 'image'),
					edge('w_e4', 'w_prompt', 'text', 'w_gen', 'prompt'),
					edge('w_e5', 'w_gen', 'mesh', 'w_prev', 'mesh'),
				],
			),
	},
];

/** A fresh, independent copy of a template's graph. */
export function instantiateTemplate(id) {
	const t = TEMPLATES.find((x) => x.id === id);
	if (!t) throw new Error(`Unknown template "${id}"`);
	return cloneWithFreshIds(t.build());
}
