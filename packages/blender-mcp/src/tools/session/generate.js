// `generate_3d`: a new model from three.ws Forge, straight into the scene.

import path from 'node:path';

import { z } from 'zod';

import { downloadGlb } from '../../lib/forge.js';
import { runSessionJob } from '../../lib/session.js';
import { generateModel, slug } from '../forge-import.js';
import { ASSET_DIR } from '../../config.js';

// Three numbers as a fixed-length array, not z.tuple: a tuple serializes to a
// draft-07 `items` array, which xAI refuses (HTTP 400) for every tool on the server.
const vec3 = z.array(z.number()).length(3);

export const def = {
	name: 'generate_3d',
	title: 'Generate a model with three.ws Forge into the scene',
	annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
	description:
		'Generate a model from a text prompt or a reference image on the three.ws Forge pipeline and import it ' +
		'into the live scene, then save. Needs THREE_WS_API_KEY (a free three.ws account); the default image lane ' +
		'costs nothing on a free account. Generation takes tens of seconds to a couple of minutes. Only call this ' +
		'when the user asked for a generated model: search_assets first, and scripting the model is often cleaner. ' +
		'The model is set down with its bottom centre on location and scaled to target_size like import_asset. Use this when the user wants a model that no library has.',
	inputSchema: {
		prompt: z.string().min(3).optional().describe('One subject, e.g. "a weathered brass diving helmet".'),
		image: z.string().optional().describe('Local PNG, JPEG or WebP to reconstruct from.'),
		image_url: z.string().optional().describe('A public https image to reconstruct from.'),
		tier: z.enum(['draft', 'standard', 'high']).optional().describe('Default "standard".'),
		target_size: z.number().positive().optional().describe('Scale so the largest dimension is this many metres.'),
		location: vec3.optional().describe('Where the bottom centre goes. Default [0, 0, 0].'),
		name: z.string().optional().describe('Name for the imported root object.'),
	},
	async handler(args) {
		const { prompt, imageUrl, submitted, finished } = await generateModel(args);
		// A cached result has no job id; the GLB's own name is unique either way.
		const stem = path.basename(new URL(finished.glb_url).pathname, '.glb');
		const file = path.join(ASSET_DIR, 'forge', `${slug(prompt || 'reference-image')}-${stem}.glb`);
		const download = await downloadGlb(finished.glb_url, file);
		const placed = await runSessionJob({
			op: 'session_import',
			input: download.path,
			target_size: args?.target_size,
			location: args?.location,
			name: args?.name,
		});
		return {
			...placed,
			ok: true,
			prompt: prompt || null,
			reference_image: imageUrl || null,
			job_id: submitted.job_id || null,
			cached: finished.cached === true,
			backend: finished.backend || submitted.backend,
			glb_url: finished.glb_url,
			glb: download.path,
			generation_ms: finished.elapsed_ms,
		};
	},
};
