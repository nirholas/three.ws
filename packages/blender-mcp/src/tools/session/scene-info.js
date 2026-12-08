// `get_scene_info`: what is in the live scene, measured.

import { z } from 'zod';

import { runSessionJob } from '../../lib/session.js';

export const FIELDS = ['size', 'ground', 'topology', 'materials', 'weights'];

export const def = {
	name: 'get_scene_info',
	title: 'Describe the live scene',
	annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	description:
		'Describe the live session scene: every object with its type, parent, transform, triangle count and modifiers, ' +
		'plus scene counts and animations. Ask for more with fields: "size" (world bounding box per object and for ' +
		'the selection), "ground" (whether it sits on, above or below z=0), "topology" (quads, tris, ngons, ' +
		'non-manifold, boundary and wire edges, loose vertices, on the evaluated mesh an export would ship), ' +
		'"materials" (slots, Principled values, which image feeds which socket), "weights" (armature, unweighted ' +
		'vertices, influences per vertex). Narrow with query (name contains) or root (an object and its children). Use this to inspect the scene before and after you change it.',
	inputSchema: {
		fields: z.array(z.enum(FIELDS)).optional().describe('Extra measurements to include.'),
		query: z.string().optional().describe('Only objects whose name contains this (case-insensitive).'),
		root: z.string().optional().describe('Only this object and everything parented under it.'),
	},
	async handler(args) {
		const payload = await runSessionJob({
			op: 'session_info',
			fields: args?.fields || [],
			query: args?.query || undefined,
			root: args?.root || undefined,
		});
		return { ...payload, ok: true };
	},
};
