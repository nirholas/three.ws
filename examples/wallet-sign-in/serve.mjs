// Serves index.html on localhost and forwards /api/* to three.ws.
// Local development only: it presents this page's requests as same-site.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const API = 'https://three.ws';
const PORT = Number(process.env.PORT) || 3000;
const page = new URL('./index.html', import.meta.url);

createServer(async (req, res) => {
	try {
		if (req.headers.host !== `localhost:${PORT}`) return res.writeHead(403).end('Open http://localhost:' + PORT);
		const url = new URL(req.url, API);
		if (!url.pathname.startsWith('/api/')) {
			if (url.pathname !== '/') return res.writeHead(404).end('Not found');
			return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await readFile(page));
		}
		// Another site must not be able to use this proxy with your session.
		const { origin } = req.headers;
		if (origin && origin !== `http://localhost:${PORT}`) return res.writeHead(403).end('Cross-site request blocked');

		const headers = { origin: API };
		for (const name of ['accept', 'content-type', 'cookie', 'x-csrf-token']) {
			if (req.headers[name]) headers[name] = req.headers[name];
		}
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		const body = chunks.length ? Buffer.concat(chunks) : undefined;
		const upstream = await fetch(API + url.pathname + url.search, { method: req.method, headers, body, redirect: 'manual' });

		const out = { 'content-type': upstream.headers.get('content-type') ?? 'application/json' };
		// Drop Domain so the browser stores the cookie for localhost.
		const cookies = upstream.headers.getSetCookie().map((c) => c.replace(/;\s*domain=[^;]*/i, ''));
		if (cookies.length) out['set-cookie'] = cookies;
		res.writeHead(upstream.status, out).end(Buffer.from(await upstream.arrayBuffer()));
	} catch (err) {
		console.error(err.message);
		if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ error: 'proxy_error', error_description: 'three.ws did not answer.' }));
	}
}).listen(PORT, 'localhost', () => console.log(`Open http://localhost:${PORT}`));
