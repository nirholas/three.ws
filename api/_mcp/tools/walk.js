// Move an avatar through a /walk world from an MCP client.
//
//   walk_session_open  open a remote-control session for one of your avatars;
//                      returns the controlUrl you open in a browser
//   walk_to            walk the avatar to x/z or to a named place; with a
//                      baked navmesh it plans a path around obstacles
//   walk_state         where the avatar is and how the last walk went
//
// These wrap the same queue as the REST channel (api/walk/control/[action].js,
// both over api/_lib/walk-control.js): a command an MCP client pushes is
// delivered to the open page exactly like one pushed over REST. The caller is
// the authenticated avatar owner, so no control token travels through the
// model; a session is only drivable by the account that opened it.

import {
	GESTURE_ORDER,
	WORLD_RADIUS,
	clampToWorld,
	createControlSession,
	sessionForOwner,
	enqueueCommand,
	sessionState,
	WalkControlError,
} from '../../_lib/walk-control.js';
import { env } from '../../_lib/env.js';

function rpcError(code, message, data) {
	const e = new Error(message);
	e.code = code;
	e.data = data;
	return e;
}

function absoluteUrl(path) {
	const origin = String(env.APP_ORIGIN).replace(/\/$/, '');
	return `${origin}${path}`;
}

async function ownedSession(sessionId, auth) {
	const session = await sessionForOwner(sessionId, auth.userId);
	if (!session) {
		throw rpcError(-32602, 'No live walk session with that id belongs to you. Open one with walk_session_open.');
	}
	return session;
}

function describeNav(nav) {
	if (!nav?.status) return 'No walk reported yet.';
	const where = nav.place ? ` to ${nav.place}` : nav.target ? ` to (${nav.target.x.toFixed(1)}, ${nav.target.z.toFixed(1)})` : '';
	switch (nav.status) {
		case 'walking':
			return `Walking${where}.`;
		case 'arrived':
			return `Arrived${where}.`;
		case 'unreachable':
			return `Could not walk${where}: ${nav.reason === 'unknown_place' ? 'no place by that name in this world' : 'there is no way there from here'}.`;
		case 'cancelled':
			return `The walk${where} was cancelled.`;
		case 'stuck':
			return `The walk${where} stopped: something is in the way.`;
		default:
			return 'Standing still.';
	}
}

export const toolDefs = [
	{
		name: 'walk_session_open',
		title: 'Open a walk session',
		annotations: {
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
		description:
			'Use this to let an agent drive one of your avatars around the /walk world: it opens a remote-control session and returns the controlUrl to open in a browser. The avatar moves only while that page is open. Then call walk_to to move it and walk_state to see where it is. Use list_my_avatars first to find the avatar id.',
		inputSchema: {
			type: 'object',
			properties: {
				avatar_id: { type: 'string', format: 'uuid', description: 'An avatar you own (from list_my_avatars). Omit to walk your default avatar.' },
				env: {
					type: 'string',
					maxLength: 64,
					description: 'Environment to open: park, beach, cyberpunk, gallery, office or void.',
				},
				label: { type: 'string', maxLength: 120, description: 'A label for this session, for your own records.' },
			},
			additionalProperties: false,
		},
		scope: 'avatars:write',
		async handler(args, auth) {
			let created;
			try {
				created = await createControlSession({
					ownerId: auth.userId,
					avatarId: args.avatar_id || null,
					env: args.env || null,
					label: args.label || 'mcp',
				});
			} catch (e) {
				if (e instanceof WalkControlError) throw rpcError(-32602, e.message);
				throw e;
			}
			const controlUrl = absoluteUrl(created.controlUrl);
			const out = {
				session_id: created.sessionId,
				control_url: controlUrl,
				expires_at: created.expiresAt,
				avatar_id: created.avatarId,
				world_radius_m: WORLD_RADIUS,
				gestures: [...GESTURE_ORDER],
			};
			return {
				content: [
					{
						type: 'text',
						text: `Walk session ${created.sessionId} is open. Open this link in a browser so the avatar can move (it carries the session's control key, so share it only with people who may drive it): ${controlUrl}\nThen call walk_to with session_id and x/z (metres, the world is a ${WORLD_RADIUS * 2} m disc centred on 0,0) or a place name.`,
					},
				],
				structuredContent: out,
			};
		},
	},
	{
		name: 'walk_to',
		title: 'Walk an avatar to a point or place',
		annotations: {
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
		description:
			'Use this to move the avatar of an open walk session to a point (x and z in metres) or to a named place (a landmark of the current environment, such as "the old shade tree" in the park, or a named object). When the world has a navmesh the avatar plans a path around walls and props. Returns at once with the queued command; call walk_state to see walking, arrived or unreachable.',
		inputSchema: {
			type: 'object',
			properties: {
				session_id: { type: 'string', format: 'uuid', description: 'From walk_session_open.' },
				x: { type: 'number', minimum: -50, maximum: 50, description: 'Target x in metres.' },
				z: { type: 'number', minimum: -50, maximum: 50, description: 'Target z in metres.' },
				place: { type: 'string', minLength: 1, maxLength: 80, description: 'A landmark or named object to walk to, instead of x and z.' },
				speed: { type: 'number', minimum: 0.1, maximum: 1, description: 'Pace from 0.1 (stroll) to 1 (full walk).' },
			},
			required: ['session_id'],
			additionalProperties: false,
		},
		scope: 'avatars:write',
		async handler(args, auth) {
			const hasPoint = Number.isFinite(args.x) && Number.isFinite(args.z);
			const place = typeof args.place === 'string' ? args.place.trim() : '';
			if (!hasPoint && !place) throw rpcError(-32602, 'Give x and z, or a place name.');
			const session = await ownedSession(args.session_id, auth);
			const payload = { speed: Number.isFinite(args.speed) ? args.speed : null };
			if (hasPoint) Object.assign(payload, clampToWorld(args.x, args.z));
			if (place) payload.place = place;
			const out = await enqueueCommand(session.id, 'move', payload);
			if (!out.ok) throw rpcError(-32000, `This session already took ${out.limit} commands in the last minute. Wait a moment and try again.`);
			const state = await sessionState(session);
			const target = place ? place : `(${payload.x.toFixed(2)}, ${payload.z.toFixed(2)})`;
			const result = {
				queued: true,
				command: out.command,
				target: place ? { place } : { x: payload.x, z: payload.z },
				page_connected: state.connected,
			};
			return {
				content: [
					{
						type: 'text',
						text: state.connected
							? `Walking to ${target}. Call walk_state to follow it.`
							: `Queued a walk to ${target}. The walk page is not open, so the avatar moves once someone opens the session's control link.`,
					},
				],
				structuredContent: result,
			};
		},
	},
	{
		name: 'walk_state',
		title: 'Walk session state',
		annotations: {
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
		description:
			"Read where a walk session's avatar is, whether the page is connected, and how the last walk went (navigation.status: walking, arrived, unreachable, cancelled or stuck). Use after walk_to.",
		inputSchema: {
			type: 'object',
			properties: {
				session_id: { type: 'string', format: 'uuid', description: 'From walk_session_open.' },
			},
			required: ['session_id'],
			additionalProperties: false,
		},
		scope: 'avatars:read',
		async handler(args, auth) {
			const session = await ownedSession(args.session_id, auth);
			const state = await sessionState(session);
			const where = state.position ? `at (${state.position.x.toFixed(2)}, ${state.position.z.toFixed(2)})` : 'position not reported yet';
			const page = state.connected ? 'The walk page is open' : 'The walk page is not open';
			return {
				content: [{ type: 'text', text: `${page}; the avatar is ${where} in ${state.env || 'the default world'}. ${describeNav(state.navigation)}` }],
				structuredContent: state,
			};
		},
	},
];
