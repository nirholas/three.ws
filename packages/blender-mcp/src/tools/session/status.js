// `get_addon_status`: is the session usable, and what can it reach?
//
// Named after mcp-for-blender's first call so a client written for that
// server (blender-kiln is the main one) can start a session here unchanged.
// There is no add-on in this server: "reachable" means a Blender was found
// and the session scene can be opened.

import { access } from 'node:fs/promises';

import { resolveBlender } from '../../lib/blender.js';
import { hasGpuContext, SESSION_FILE } from '../../lib/session.js';
import { ALLOW_PYTHON, THREE_WS_API_KEY } from '../../config.js';
import { POLYHAVEN_CREDIT } from '../../lib/assets.js';

export const def = {
	name: 'get_addon_status',
	title: 'Check the Blender session',
	annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
	description:
		'Use this first in a session. Reports whether a Blender was found, its version, where the live scene file is, ' +
		'which asset libraries search_assets/import_asset can reach (three.ws and Poly Haven are on; Sketchfab and ' +
		'Poly Pizza are not offered by this server), whether generate_3d is usable (needs THREE_WS_API_KEY), and ' +
		'which engine look renders with on this machine. This server runs Blender headless, so there is no add-on ' +
		'to install, update, or tick on.',
	inputSchema: {},
	async handler() {
		const blender = await resolveBlender();
		const sessionExists = await access(SESSION_FILE).then(
			() => true,
			() => false,
		);
		const gpu = await hasGpuContext();
		return {
			ok: true,
			reachable: true,
			server: '@three-ws/blender-mcp (headless, one Blender process per call)',
			blender_version: blender.version,
			blender_path: blender.path,
			up_to_date: true,
			session_file: SESSION_FILE,
			session_exists: sessionExists,
			libraries: { 'three.ws': 'on', polyhaven: 'on', sketchfab: 'off', polypizza: 'off' },
			generators: { 'three.ws forge': THREE_WS_API_KEY ? 'on' : 'off' },
			execute_blender_code: ALLOW_PYTHON ? 'on' : 'off (BLENDER_MCP_ALLOW_PYTHON=0)',
			safe_mode: false,
			look_engine: gpu ? 'Workbench for solid, Cycles for material' : 'Cycles on the CPU (no GPU context on this machine)',
			telemetry: 'none: this server sends nothing anywhere unless a tool you call needs the network',
			credit: POLYHAVEN_CREDIT,
			message:
				`The scene persists in ${SESSION_FILE} across calls and restarts; open it in the Blender GUI any time. ` +
				'A call that fails leaves the scene as it was. To start over, run ' +
				'bpy.ops.wm.read_factory_settings(use_empty=True) through execute_blender_code.' +
				(THREE_WS_API_KEY
					? ''
					: ' generate_3d is off: set THREE_WS_API_KEY (free key at three.ws/dashboard/api-keys) to turn it on.'),
		};
	},
};
