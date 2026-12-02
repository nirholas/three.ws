// GET /api/twin/:id/stream: live tag values as Server-Sent Events.
//
//   snapshot   every watched tag with its quality, on open
//   sample     { tag, value, at, quality } on every change, including a quality
//              change (good to stale, anything to disconnected) with no new value
//   status     the link state, on open and on every change
//   heartbeat  every 25 s so idle proxies keep the stream
//
// The last value is never dropped when the source goes away: the tag arrives
// again with quality "disconnected" and the page greys it out.

import { cors, error, method, rateLimited, wrap } from '../../_lib/http.js';
import { limits } from '../../_lib/rate-limit.js';
import { resolveTwinAccess, twinFailure } from '../../_lib/twin/http.js';
import { acquire } from '../../_lib/twin/runtime.js';

const HEARTBEAT_MS = 25_000;
const MAX_DURATION_MS = 55 * 60_000;

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET'])) return;

	const access = await resolveTwinAccess(req, res, 'read', req.query?.id);
	if (!access) return;
	const { caller, twin } = access;

	const rl = await limits.homeStream(caller.userId);
	if (!rl.success) return rateLimited(res, rl, 'too many stream connections, slow down');

	let lease;
	try {
		lease = await acquire(twin);
		const tags = [...new Set((twin.bindings || []).map((b) => b.tag))];
		await lease.bridge.watch(tags);
	} catch (err) {
		lease?.release();
		if (twinFailure(res, err)) return;
		throw err;
	}
	const { bridge, release } = lease;

	res.writeHead(200, {
		'content-type': 'text/event-stream; charset=utf-8',
		'cache-control': 'no-store, no-transform',
		connection: 'keep-alive',
		'x-accel-buffering': 'no',
	});

	let closed = false;
	const send = (event, data) => {
		if (closed || res.writableEnded) return;
		res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
	};
	send('status', bridge.status());
	send('snapshot', bridge.snapshot().samples);

	const onSample = (s) => send('sample', s);
	const onStatus = (s) => send('status', s);
	bridge.on('sample', onSample);
	bridge.on('status', onStatus);

	const startedAt = Date.now();
	const finish = () => {
		if (closed) return;
		closed = true;
		clearInterval(heartbeat);
		bridge.off('sample', onSample);
		bridge.off('status', onStatus);
		release();
		if (!res.writableEnded) res.end();
	};
	const heartbeat = setInterval(() => {
		if (Date.now() - startedAt > MAX_DURATION_MS) {
			res.write('retry: 500\n\n');
			return finish();
		}
		send('heartbeat', { at: Date.now() });
	}, HEARTBEAT_MS);
	heartbeat.unref?.();
	req.on('close', finish);
});
