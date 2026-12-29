export { Room } from './room.js';

// A room id is 128 random bits made in the browser. Whoever has it can use that stage.
const PATH = /^\/(mcp|ws)\/([0-9a-f]{32})\/?$/;
const MAX_BODY = 20_000;

export default {
	async fetch(request, env) {
		const url = new URL(request.url);
		const [, kind, room] = PATH.exec(url.pathname) ?? [];
		if (!kind) return url.pathname.startsWith('/.well-known/') || /^\/(mcp|ws)/.test(url.pathname) ? Response.json({ error: 'not_found' }, { status: 404 }) : env.ASSETS.fetch(request);
		const stage = env.ROOM.get(env.ROOM.idFromName(room));
		if (kind === 'ws') {
			if (request.headers.get('upgrade') !== 'websocket') return new Response('Open this with a WebSocket.', { status: 426 });
			if (request.headers.get('origin') !== url.origin) return new Response('Not from this site.', { status: 403 });
			return stage.fetch(request);
		}
		if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
		if (Number(request.headers.get('content-length')) > MAX_BODY) return new Response('Too large.', { status: 413 });
		return stage.fetch(request);
	},
};
