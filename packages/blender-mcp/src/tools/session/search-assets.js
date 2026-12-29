// `search_assets`: find a ready-made CC0 asset before building one.

import { z } from 'zod';

import { searchPolyhaven, searchThreeWs, thumbnailBlock } from '../../lib/assets.js';

export const SOURCES = ['three.ws', 'polyhaven', 'sketchfab', 'polypizza'];
export const ASSET_TYPES = ['models', 'characters', 'textures', 'hdris'];

export function unavailableSource(source) {
	const label = source === 'sketchfab' ? 'Sketchfab' : 'Poly Pizza';
	return Object.assign(
		new Error(
			`${label} is not offered by this Blender server. Search source "three.ws" (CC0 props and rigged ` +
				'characters) or "polyhaven" (CC0 models, textures, HDRIs), or build the asset.',
		),
		{ code: 'source_unavailable' },
	);
}

export const def = {
	name: 'search_assets',
	title: 'Search CC0 asset libraries',
	annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
	description:
		'Search a free CC0 library for an asset to bring into the scene with import_asset. source "three.ws" ' +
		'(default) is the three.ws catalog: props and objects (asset_type "models") and rigged humanoids ' +
		'("characters"), one web GLB each. source "polyhaven" is Poly Haven: "models", PBR "textures", "hdris". ' +
		'Every word of the query must match; if nothing matches all of them the closest partial matches come back ' +
		'with relaxed: true. previews returns that many thumbnails inline. Results carry each asset\'s id and licence. Use this to find a model, texture or HDRI before import_asset.',
	inputSchema: {
		source: z.enum(SOURCES).optional().describe('Default "three.ws".'),
		query: z.string().optional().describe('What to look for, e.g. "wooden chair". Omit to list the most popular.'),
		asset_type: z.enum(ASSET_TYPES).optional().describe('Narrow by type. three.ws: models | characters. polyhaven: models | textures | hdris.'),
		limit: z.number().int().min(1).max(30).optional().describe('Default 10.'),
		previews: z.number().int().min(0).max(8).optional().describe('Thumbnails to return inline. Default 0.'),
	},
	async handler(args) {
		const source = args?.source || 'three.ws';
		if (source === 'sketchfab' || source === 'polypizza') throw unavailableSource(source);
		const request = { query: args?.query || '', assetType: args?.asset_type, limit: args?.limit || 10 };
		const found = source === 'polyhaven' ? await searchPolyhaven(request) : await searchThreeWs(request);
		return { ok: true, ...found, previews: Math.min(args?.previews || 0, found.results.length) };
	},

	async attachments(result) {
		const blocks = [];
		for (const item of result.results.slice(0, result.previews || 0)) {
			const block = await thumbnailBlock(item.thumbnail);
			if (block) blocks.push(block);
		}
		return blocks;
	},
};
