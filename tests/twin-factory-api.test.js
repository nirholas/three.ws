// /api/twin-factory against the real twin-optimizer worker (uvicorn in a child
// process): discovery, the unconfigured 503, a real optimize and simulate run,
// and input rejection. Skipped when no Python with the worker's packages is
// available (set TWIN_WORKER_PYTHON to one).

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const python = process.env.TWIN_WORKER_PYTHON || 'python3';
const hasWorkerDeps = spawnSync(python, ['-c', 'import ortools, simpy, fastapi, uvicorn']).status === 0;

const freePort = () =>
	new Promise((resolve) => {
		const s = net.createServer();
		s.listen(0, '127.0.0.1', () => {
			const { port } = s.address();
			s.close(() => resolve(port));
		});
	});

async function waitFor(url, ms = 20000) {
	const end = Date.now() + ms;
	for (;;) {
		try {
			if ((await fetch(url)).ok) return;
		} catch {}
		if (Date.now() > end) throw new Error('worker did not start');
		await new Promise((r) => setTimeout(r, 200));
	}
}

const problem = {
	depot: { x: 0, z: 0 },
	slots: [0, 1, 2, 3].map((i) => ({ x: 2 * i, z: 0 })),
	items: [
		{ uid: 'a', allowed: [0, 1, 2, 3], depotWeight: 10 },
		{ uid: 'b', allowed: [0, 1, 2, 3], depotWeight: 1 },
	],
	edges: [[0, 1, 4]],
	anchors: [],
};
const line = [
	{ id: 'A', name: 'Saw', cycle: 30, quantity: 1, operators: 1, buffer: 5 },
	{ id: 'B', name: 'Mill', cycle: 60, quantity: 1, operators: 1, buffer: 5 },
];

describe.skipIf(!hasWorkerDeps)('api/twin-factory with the real worker', () => {
	let worker;
	let server;
	let origin;
	let workerOrigin;
	let handler;

	beforeAll(async () => {
		const port = await freePort();
		workerOrigin = `http://127.0.0.1:${port}`;
		worker = spawn(python, ['-m', 'uvicorn', 'main:app', '--port', String(port), '--log-level', 'warning'], {
			cwd: new URL('../workers/twin-optimizer', import.meta.url).pathname,
			env: { ...process.env, API_KEY: 'twin-test-key', MAX_TIME_LIMIT: '5' },
			stdio: 'ignore',
		});
		await waitFor(`${workerOrigin}/health`);
		handler = (await import('../api/twin-factory.js')).default;
		server = createServer((req, res) => {
			req.query = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
			return handler(req, res);
		});
		await new Promise((r) => server.listen(0, '127.0.0.1', r));
		origin = `http://127.0.0.1:${server.address().port}`;
	}, 40000);

	afterAll(async () => {
		delete process.env.GCP_TWIN_OPTIMIZER_URL;
		delete process.env.GCP_RECONSTRUCTION_KEY;
		worker?.kill();
		await new Promise((r) => server?.close(r));
	});

	const post = (action, body) => fetch(`${origin}/api/twin-factory?action=${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

	it('answers 503 solver_unavailable while the worker is not configured', async () => {
		delete process.env.GCP_TWIN_OPTIMIZER_URL;
		const r = await post('optimize', { problem });
		expect(r.status).toBe(503);
		expect((await r.json()).error).toBe('solver_unavailable');
		expect((await (await fetch(`${origin}/api/twin-factory`)).json()).configured).toBe(false);
	});

	it('optimises and simulates through the worker', async () => {
		process.env.GCP_TWIN_OPTIMIZER_URL = workerOrigin;
		process.env.GCP_RECONSTRUCTION_KEY = 'twin-test-key';
		const o = await post('optimize', { problem, time_limit: 3 });
		expect(o.status).toBe(200);
		const ob = await o.json();
		expect(ob.ok).toBe(true);
		expect(ob.assign[0]).toBe(0); // the heavy item takes the slot at the depot
		const s = await post('simulate', { stations: line });
		expect(s.status).toBe(200);
		const sb = await s.json();
		expect(sb.bottleneck).toBe('B');
		expect(sb.theoreticalPerHour).toBe(60);
	}, 30000);

	it('rejects bad input and unknown actions', async () => {
		process.env.GCP_TWIN_OPTIMIZER_URL = workerOrigin;
		process.env.GCP_RECONSTRUCTION_KEY = 'twin-test-key';
		expect((await post('optimize', { problem: { slots: [], items: [] } })).status).toBe(400);
		expect((await post('simulate', { stations: [] })).status).toBe(400);
		expect((await post('explode', {})).status).toBe(400);
	});

	it('does not leak the worker when its key is wrong', async () => {
		process.env.GCP_TWIN_OPTIMIZER_URL = workerOrigin;
		process.env.GCP_RECONSTRUCTION_KEY = 'wrong';
		const r = await post('simulate', { stations: line });
		expect(r.status).toBe(502);
		expect((await r.json()).error).toBe('solver_unavailable');
	});
});
