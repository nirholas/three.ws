// The Scene Studio agent's tool catalog and system prompt: plain data, kept
// apart from agent-tab.js (which needs the editor and a browser) so a live
// check can send /api/scene/agent exactly what the tab sends
// (scripts/material-graph-live-check.mjs).

// ── Tool catalog ─────────────────────────────────────────────────────────
// OpenAI-wire function tools (api/_lib/client-tool-round.js normalizes this
// exact shape). Kept intentionally small and scene-scoped: the agent reads
// and mutates the OPEN scene, it does not manage named server-side scenes
// (that is packages/scene-mcp's job against /api/diorama, for an MCP client).
export const TOOLS = [
	{
		type: 'function',
		function: {
			name: 'list_objects',
			description: "List every object currently in the scene: uuid, name, type, and position. Call this first to see what's there before moving, scaling, recoloring, or deleting anything.",
			parameters: { type: 'object', properties: {} },
		},
	},
	{
		type: 'function',
		function: {
			name: 'add_object',
			description: 'Generate one new 3D object from a short description and add it to the scene (e.g. "a red wooden chair"). Takes 10-60 seconds to forge a real mesh.',
			parameters: {
				type: 'object',
				properties: { prompt: { type: 'string', description: 'A short description of the single object to generate.' } },
				required: ['prompt'],
			},
		},
	},
	{
		type: 'function',
		function: {
			name: 'build_world',
			description: 'Generate a whole small scene (ground, several placed objects) from one sentence and add every object to the scene. Use for "build me a..." requests with multiple things; use add_object for a single item.',
			parameters: {
				type: 'object',
				properties: { prompt: { type: 'string', description: 'A sentence describing the world to build.' } },
				required: ['prompt'],
			},
		},
	},
	{
		type: 'function',
		function: {
			name: 'move_object',
			description: 'Move an object to an absolute position (scene units).',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' },
				},
				required: ['uuid', 'x', 'y', 'z'],
			},
		},
	},
	{
		type: 'function',
		function: {
			name: 'rotate_object',
			description: 'Set an object\'s rotation, in degrees, around each axis.',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' },
				},
				required: ['uuid', 'x', 'y', 'z'],
			},
		},
	},
	{
		type: 'function',
		function: {
			name: 'scale_object',
			description: 'Scale an object uniformly or per-axis (1 = original size).',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' },
				},
				required: ['uuid', 'x', 'y', 'z'],
			},
		},
	},
	{
		type: 'function',
		function: {
			name: 'set_material_color',
			description: "Set an object's base material color.",
			parameters: {
				type: 'object',
				properties: { uuid: { type: 'string' }, color: { type: 'string', description: 'CSS color, e.g. "#ff6a3d" or "tomato".' } },
				required: ['uuid', 'color'],
			},
		},
	},
	{
		type: 'function',
		function: {
			name: 'build_material',
			description:
				'Build a real-time material node graph from a description (brushed steel, glowing lava veins, wet cobblestone) and apply it to one mesh. Use it for any look beyond a flat color. Takes a few seconds.',
			parameters: {
				type: 'object',
				properties: {
					prompt: { type: 'string', description: 'What the surface should look like, in plain words.' },
					uuid: { type: 'string', description: 'The mesh to apply it to. Omit to use the selected object.' },
				},
				required: ['prompt'],
			},
		},
	},
	{
		type: 'function',
		function: {
			name: 'delete_object',
			description: 'Remove an object from the scene.',
			parameters: { type: 'object', properties: { uuid: { type: 'string' } }, required: ['uuid'] },
		},
	},
	{
		type: 'function',
		function: {
			name: 'bake_navmesh',
			description: 'Bake a navmesh from the scene so avatars can walk around walls and props. Saved with the scene. All parameters are optional, in metres (slope in degrees).',
			parameters: {
				type: 'object',
				properties: {
					agent_radius: { type: 'number', description: 'How far the walker keeps from walls (default 0.3).' },
					agent_height: { type: 'number', description: 'Walker height (default 1.7).' },
					max_climb: { type: 'number', description: 'Tallest step it can climb (default 0.35).' },
					max_slope: { type: 'number', description: 'Steepest walkable slope in degrees (default 45).' },
					cell_size: { type: 'number', description: 'Bake resolution (default 0.1; smaller is finer and slower).' },
				},
			},
		},
	},
	{
		type: 'function',
		function: {
			name: 'walk_to',
			description: 'Walk an object (usually the avatar) along the navmesh to another object or to a point, going around obstacles. Bakes a navmesh first if the scene has none.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'Name or uuid of the object that walks. Omit for the scene avatar.' },
					target: { type: 'string', description: 'Name or uuid of the object to walk up to.' },
					x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' },
				},
			},
		},
	},
];

export const SYSTEM_PROMPT = [
	'You are the Scene Studio agent on three.ws, a 3D scene editor. You help the visitor build and edit the 3D scene they have open by calling tools: every tool call is a real, undoable edit to their live scene.',
	"Call list_objects before you move, scale, recolor, or delete anything you haven't just created, so you act on the right uuid.",
	'Use add_object for one new item, build_world for a whole small scene from a sentence. Both take real time to generate; say so briefly rather than going quiet.',
	'Use set_material_color for a plain color and build_material for any richer surface (metal, stone, glow, patterns); build_material shows its node graph in the Nodes tab so the visitor can tweak it.',
	'After acting, reply with a short, concrete sentence about what changed. Never claim to have done something you did not call a tool for.',
	'To make something walk, call walk_to; it bakes a navmesh when the scene has none, and bake_navmesh rebakes after the layout changed.',
	'If a request is ambiguous (which object, what color), make the most reasonable choice yourself rather than asking a clarifying question. Only ask when truly nothing reasonable can be inferred.',
].join(' ');
