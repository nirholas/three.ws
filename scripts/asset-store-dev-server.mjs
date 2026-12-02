#!/usr/bin/env node
// Local API for the team asset store, running the real handlers on an in-process
// Postgres with the production schema, so nothing touches the production database.
//
//   node scripts/asset-store-dev-server.mjs [--port 3378] [--users 2]
//
// Prints one JSON line when ready: { port, users: [{ id, name, cookie }] }.
// `cookie` is a real session token for the __Host-sid cookie. Point vite at it
// with DEV_API_PROXY=http://127.0.0.1:<port>. Adding an asset by link downloads
// the file for real, so the machine needs outbound https.
import http from 'node:http';

const args = process.argv.slice(2);
const flag = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const port = Number(flag('--port', 0));
const userCount = Number(flag('--users', 2));

process.env.JWT_SECRET ||= 'asset-store-dev-only-secret-0123456789abcdef';
process.env.NODE_ENV = 'development';
delete process.env.REDIS_URL;
delete process.env.UPSTASH_REDIS_REST_URL;

const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
const { sql } = await useIsolatedDb();
const { createSession } = await import('../api/_lib/auth.js');
const workspaces = (await import('../api/workspaces/[...route].js')).default;
const csrf = (await import('../api/csrf-token.js')).default;
const auth = (await import('../api/auth/[action].js')).default;

const users = [];
for (let i = 0; i < userCount; i++) {
	const name = i === 0 ? 'Ada Owner' : `Editor ${i}`;
	const [u] = await sql`insert into users (email, display_name) values (${`asset-dev-${i}@example.invalid`}, ${name}) returning id`;
	users.push({ id: u.id, name, cookie: await createSession({ userId: u.id, userAgent: 'asset-store-dev', ip: '127.0.0.1', recordActivity: false }) });
}

const server = http.createServer((req, res) => {
	const path = req.url.split('?')[0];
	const handler = path.startsWith('/api/workspaces') ? workspaces : path === '/api/csrf-token' ? csrf : path === '/api/auth/me' ? auth : null;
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
server.listen(port, '127.0.0.1', () => {
	console.log(JSON.stringify({ port: server.address().port, users: users.map(({ id, name, cookie }) => ({ id, name, cookie })) }));
});
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
