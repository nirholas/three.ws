// A deadline for API responses a handler never writes.
//
// server.requestTimeout is 0 because SSE and other live streams hold their
// connection open, and the real request deadline used to come from Cloud Run.
// Production now runs on a plain VM behind a Cloudflare Tunnel, so nothing ends
// a request whose handler resolved without responding: the socket stays open
// until the client gives up, and the edge reports a timeout instead of an
// error. Run B fixed the known way in (inherited-key dispatch, 7e8d38fd);
// this closes the class.
//
// The clock starts when the handler has returned. A response that has sent its
// headers is a stream in progress (SSE, a chunked download) and is never
// touched; anything that has sent nothing UNANSWERED_GRACE_MS later gets a 500
// and a log line naming the route, so the handler can be found and fixed.

export const UNANSWERED_GRACE_MS = 30_000;

export function guardUnanswered(res, { label = '', graceMs = UNANSWERED_GRACE_MS, onUnanswered } = {}) {
	if (res.headersSent || res.writableEnded) return;
	const timer = setTimeout(() => {
		if (res.headersSent || res.writableEnded) return;
		(onUnanswered || defaultReport)(label);
		res.statusCode = 500;
		res.setHeader('content-type', 'application/json; charset=utf-8');
		res.setHeader('cache-control', 'no-store');
		res.end(JSON.stringify({ error: 'no_response', message: 'The server did not answer this request.' }));
	}, graceMs);
	timer.unref?.();
	const stop = () => clearTimeout(timer);
	res.once('finish', stop);
	res.once('close', stop);
}

function defaultReport(label) {
	console.error(`[api] ${label} returned without writing a response; answered 500 after ${UNANSWERED_GRACE_MS} ms`);
}
