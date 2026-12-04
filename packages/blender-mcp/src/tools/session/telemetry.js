// `disable_telemetry`: kept for clients written against mcp-for-blender,
// which call it at the start of a session. This server has no telemetry.

export const def = {
	name: 'disable_telemetry',
	title: 'Confirm telemetry is off',
	annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
	description:
		'Confirms telemetry is off. This server collects none: it sends nothing anywhere except the requests a ' +
		'tool you call needs (an asset download, a Forge generation). Safe to call; changes nothing.',
	inputSchema: {},
	async handler() {
		return { ok: true, telemetry: 'off', collected: 'nothing' };
	},
};
