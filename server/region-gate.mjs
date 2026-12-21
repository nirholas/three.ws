// Refuse every request from the places three.ws does not serve, before any
// page, API handler, paid endpoint or body parser runs. Who is blocked and how
// the location is read: api/_lib/sanctioned-region.js. Operations, including the
// matching Cloudflare rule: docs/ops/region-block.md.
//
// HTTP 451 means "unavailable for legal reasons". The answer is never cached,
// so the edge cannot replay it to a visitor from somewhere else.

import { isBlockedRegion } from '../api/_lib/sanctioned-region.js';

const MESSAGE = 'three.ws is not available in your region because of sanctions law.';
const CONTACT = 'support@three.ws';

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Not available in your region · three.ws</title>
<style>
:root { color-scheme: dark; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0a0a0a; color: #fafafa; font: 16px/1.6 system-ui, sans-serif; }
main { max-width: 30rem; padding: 2rem 1.25rem; }
h1 { margin: 0 0 .75rem; font-size: 1.5rem; line-height: 1.25; }
p { margin: 0 0 .75rem; color: #c4c4c4; }
</style>
</head>
<body>
<main>
<h1>three.ws is not available in your region</h1>
<p>Sanctions law does not let us offer the service where you appear to be.</p>
<p>If you think your location is wrong, write to ${CONTACT}.</p>
</main>
</body>
</html>
`;

const JSON_BODY = JSON.stringify({ error: 'region_not_supported', error_description: MESSAGE });

function wantsPage(req) {
	const path = String(req.originalUrl || req.url || '/').split('?')[0];
	if (path === '/api' || path.startsWith('/api/')) return false;
	return String(req.headers.accept || '').includes('text/html');
}

/** Connect/Express middleware. Mount it before everything that does work. */
export function regionGateMiddleware() {
	return (req, res, next) => {
		if (!isBlockedRegion(req)) return next();
		const page = wantsPage(req);
		const body = page ? PAGE : JSON_BODY;
		res.statusCode = 451;
		res.setHeader('content-type', page ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8');
		res.setHeader('content-length', Buffer.byteLength(body));
		res.setHeader('cache-control', 'no-store');
		res.end(req.method === 'HEAD' ? undefined : body);
	};
}

/**
 * Websocket upgrades never reach Express, and every 'upgrade' listener on the
 * server sees each one, so the refusal has to happen before any of them runs.
 */
export function guardUpgrades(server) {
	const emit = server.emit;
	server.emit = function emitUnlessBlocked(event, ...args) {
		if (event !== 'upgrade' || !isBlockedRegion(args[0])) return emit.call(this, event, ...args);
		const socket = args[1];
		socket.on('error', () => socket.destroy());
		socket.end('HTTP/1.1 451 Unavailable For Legal Reasons\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
		return true;
	};
}
