#!/usr/bin/env node
// Local API for Scene Studio co-editing, running the real handlers and the real
// websocket server (api/_lib/scene-collab-server.js) on an in-process Postgres
// with the production schema, so nothing touches the production database.
//
//   node scripts/scene-collab-dev-server.mjs [--port 3377] [--users 2]
//
// Prints one JSON line when ready: { port, users: [{ id, name, cookie }] }.
// `cookie` is a real session token for the __Host-sid cookie. Point vite at it
// with DEV_API_PROXY=http://127.0.0.1:<port> (the /api proxy forwards upgrades).
// tests/e2e/scene-collab.spec.js starts this itself.
import http from 'node:http';

const args = process.argv.slice(2);
const flag = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const port = Number(flag('--port', 0));
const userCount = Number(flag('--users', 2));

process.env.JWT_SECRET ||= 'scene-collab-dev-only-secret-0123456789abcdef';
process.env.NODE_ENV = 'development';
delete process.env.REDIS_URL;
delete process.env.UPSTASH_REDIS_REST_URL;

const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
const { sql } = await useIsolatedDb();
const { createSession } = await import('../api/_lib/auth.js');
const { attachSceneCollab, flushSceneCollab } = await import('../api/_lib/scene-collab-server.js');
const rooms = (await import('../api/scene/rooms.js')).default;
const auth = (await import('../api/auth/[action].js')).default;

const users = [];
for (let i = 0; i < userCount; i++) {
	const name = i === 0 ? 'Ada Owner' : `Editor ${i}`;
	const [u] = await sql`insert into users (email, display_name) values (${`collab-dev-${i}@example.invalid`}, ${name}) returning id`;
	users.push({ id: u.id, name, cookie: await createSession({ userId: u.id, userAgent: 'scene-collab-dev', ip: '127.0.0.1', recordActivity: false }) });
}

const server = http.createServer((req, res) => {
	const path = req.url.split('?')[0];
	const handler = path === '/api/scene/rooms' ? rooms : path === '/api/auth/me' ? auth : null;
	if (!handler) {
		res.writeHead(404, { 'content-type': 'application/json' });
		res.end('{"error":"not_found"}');
		return;
	}
	req.query = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
	Promise.resolve(handler(req, res)).catch((err) => {
		console.error(err);
		if (!res.headersSent) res.writeHead(500);
		res.end();
	});
});
attachSceneCollab(server);
server.listen(port, '127.0.0.1', () => {
	console.log(JSON.stringify({ port: server.address().port, users: users.map(({ id, name, cookie }) => ({ id, name, cookie })) }));
});
for (const sig of ['SIGTERM', 'SIGINT']) {
	process.on(sig, () => flushSceneCollab().finally(() => process.exit(0)));
}
