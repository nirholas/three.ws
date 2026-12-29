// `execute_blender_code`: run bpy against the live scene and keep the result.

import { z } from 'zod';

import { runSessionJob } from '../../lib/session.js';

export const def = {
	name: 'execute_blender_code',
	title: 'Run Python in the live scene',
	annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
	description:
		'Run Python inside Blender against the live session scene, then save the scene so the next call builds on ' +
		'it. `bpy`, `math` and `Vector` are imported; each call gets a fresh namespace, so keep state in the scene, ' +
		'not in variables. print() output comes back as stdout, and a JSON-serializable value assigned to `result` ' +
		'comes back as data. If the script raises, nothing is saved and the scene stays exactly as it was. Export ' +
		'from the script itself, e.g. bpy.ops.export_scene.gltf(filepath=..., export_format="GLB"). The script runs ' +
		'with this server\'s permissions and can read and write the local filesystem. Use this to build or change anything in the scene with Blender Python.',
	inputSchema: {
		code: z.string().min(1).describe('Python source to run in the live scene.'),
	},
	async handler(args) {
		const payload = await runSessionJob({ op: 'session_exec', code: String(args?.code ?? '') });
		return { ...payload, ok: true };
	},
};
