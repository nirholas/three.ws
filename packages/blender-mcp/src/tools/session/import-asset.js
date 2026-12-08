// `import_asset`: bring a library asset into the live scene.

import { z } from 'zod';

import { fetchPolyhaven, fetchThreeWsModel, POLYHAVEN_CREDIT } from '../../lib/assets.js';
import { runSessionJob } from '../../lib/session.js';
import { SOURCES, unavailableSource } from './search-assets.js';

// Three numbers as a fixed-length array, not z.tuple: a tuple serializes to a
// draft-07 `items` array, which xAI refuses (HTTP 400) for every tool on the server.
const vec3 = z.array(z.number()).length(3);

export const def = {
	name: 'import_asset',
	title: 'Import a library asset into the scene',
	annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
	description:
		'Download an asset found with search_assets and bring it into the live scene, then save. A model is set ' +
		'down with its bottom centre on location (default the origin) and, with target_size, scaled so its largest ' +
		'dimension is that many metres; the reply has its box. A Poly Haven texture becomes a PBR material (colour, ' +
		'normal, roughness/metal/AO, displacement), assigned to the objects in apply_to; objects without UVs get ' +
		'box projection. A Poly Haven HDRI becomes the world lighting. Files are cached beside the scene, so ' +
		're-importing is instant. Record the licence the reply gives. Use this after search_assets to bring the chosen asset into the scene.',
	inputSchema: {
		source: z.enum(SOURCES).describe('"three.ws" or "polyhaven".'),
		id: z.string().min(1).describe('The id from search_assets, e.g. "object:painted_wooden_chair_01" or "brick_floor_003".'),
		asset_type: z.enum(['models', 'characters', 'textures', 'hdris']).optional().describe('Poly Haven only; looked up when omitted.'),
		resolution: z.enum(['1k', '2k', '4k', '8k']).optional().describe('Poly Haven texture resolution. Default "1k"; the nearest available is used.'),
		target_size: z.number().positive().optional().describe('Scale a model so its largest dimension is this many metres.'),
		location: vec3.optional().describe('Where the model\'s bottom centre goes. Default [0, 0, 0].'),
		name: z.string().optional().describe('Rename the imported model\'s root object.'),
		apply_to: z.array(z.string()).optional().describe('Objects that get a Poly Haven texture material.'),
		texture_scale: z.number().positive().optional().describe('Texture tiling for a material. Default 1.'),
		strength: z.number().positive().optional().describe('HDRI world strength. Default 1.'),
	},
	async handler(args) {
		const source = args.source;
		if (source === 'sketchfab' || source === 'polypizza') throw unavailableSource(source);

		if (source === 'three.ws') {
			const { file, item } = await fetchThreeWsModel(args.id);
			const placed = await runSessionJob({
				op: 'session_import',
				input: file.path,
				target_size: args.target_size,
				location: args.location,
				name: args.name,
			});
			return { ...placed, ok: true, source, id: item.id, asset: item.name, license: item.license, downloaded_bytes: file.bytes, cached: file.cached };
		}

		const asset = await fetchPolyhaven({ id: args.id, assetType: args.asset_type, resolution: args.resolution || '1k' });
		const common = { source, id: args.id, asset: asset.name, asset_type: asset.type, resolution: asset.resolution, license: 'CC0', credit: POLYHAVEN_CREDIT, downloaded_bytes: asset.bytes };
		if (asset.type === 'models') {
			const placed = await runSessionJob({
				op: 'session_import',
				input: asset.input,
				target_size: args.target_size,
				location: args.location,
				name: args.name,
			});
			return { ...placed, ok: true, ...common };
		}
		if (asset.type === 'hdris') {
			const world = await runSessionJob({ op: 'session_world', input: asset.input, strength: args.strength });
			return { ...world, ok: true, ...common };
		}
		const material = await runSessionJob({
			op: 'session_material',
			name: args.id,
			maps: asset.maps,
			apply_to: args.apply_to,
			scale: args.texture_scale,
		});
		return { ...material, ok: true, ...common };
	},
};
