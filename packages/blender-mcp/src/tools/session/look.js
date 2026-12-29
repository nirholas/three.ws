// `look`: pictures of the live scene, one image back inline.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { ensureWorkdir } from '../../lib/blender.js';
import { hasGpuContext, runSessionJob } from '../../lib/session.js';
import { resolveOutput } from '../../lib/paths.js';
import { INLINE_IMAGE_MAX_BYTES, WORKDIR } from '../../config.js';

const VIEW_NAMES = ['front', 'back', 'left', 'right', 'top', 'bottom', 'three_quarter'];
// A direction is three numbers as a fixed-length array, not z.tuple: a tuple
// serializes to a draft-07 `items` array, which xAI refuses (HTTP 400).
const view = z.union([z.enum(VIEW_NAMES), z.array(z.number()).length(3)]);

export const def = {
	name: 'look',
	title: 'Look at the live scene',
	// Writes the PNG to disk (like blender_render) but never changes the scene.
	annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	description:
		'Render the live scene and return ONE image you can see. mode "angles" (default) frames the target and ' +
		'tiles 1-12 views into a grid: front, back, left, right, top, bottom (orthographic, for proportions), ' +
		'three_quarter, or an [x, y, z] direction (perspective). mode "viewport" renders through the scene camera ' +
		'(the headless stand-in for the viewport). mode "frames" renders an animation strip from one angle. ' +
		'shading "material" shows materials and textures; "solid" shows the bare shape in clay. Nothing it adds ' +
		'for the picture (camera, lights) is saved into the scene. The full image is also written to disk. Use this to see the scene, check proportions or confirm a change worked.',
	inputSchema: {
		mode: z.enum(['angles', 'viewport', 'frames']).optional().describe('Default "angles".'),
		target: z.array(z.string()).optional().describe('Objects to frame (children included). Default: every visible mesh.'),
		views: z.array(view).optional().describe('Views for "angles", or the one angle for "frames". Default ["three_quarter"].'),
		shading: z.enum(['material', 'solid']).optional().describe('Default "material".'),
		isolate: z.boolean().optional().describe('Hide everything but the target in the picture. Default false.'),
		frames: z.array(z.number().int()).optional().describe('Frames for mode "frames". Default: 4 spread over the scene range.'),
		frame_count: z.number().int().min(1).max(12).optional().describe('How many frames when frames is not given.'),
		max_size: z.number().int().min(256).max(2048).optional().describe('Width of the returned image in pixels. Default 768.'),
		output: z.string().optional().describe('Where to write the PNG. Default: the workdir.'),
	},
	async handler(args) {
		await ensureWorkdir();
		const output = await resolveOutput(args?.output, path.join(WORKDIR, 'look'), '.png');
		const payload = await runSessionJob({
			op: 'session_look',
			mode: args?.mode || 'angles',
			target: args?.target,
			views: args?.views,
			shading: args?.shading || 'material',
			isolate: args?.isolate === true,
			frames: args?.frames,
			frame_count: args?.frame_count,
			max_size: args?.max_size || 768,
			output,
			gpu_context: await hasGpuContext(),
		});
		return { ...payload, ok: true };
	},

	async attachments(result) {
		const data = await readFile(result.output);
		if (data.length > INLINE_IMAGE_MAX_BYTES) {
			result.inline_image_skipped = `The image is ${data.length} bytes, over the inline budget; read it from ${result.output}.`;
			return [];
		}
		return [{ type: 'image', data: data.toString('base64'), mimeType: 'image/png' }];
	},
};
