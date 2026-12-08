// The `simulation` field of a finished OpenUSD export: api/_lib/sim-validate.js
// against a real HTTP server on loopback that speaks the workers/sim-validate
// contract (POST /check answers with a check record that walks queued ->
// physics -> sensors -> done), and through the real /api/forge/export-usd
// handler with a loopback usd-export worker beside it.

import { createServer } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { checkSimulation, SIM_STAGE_LABELS, toSimulation } from '../api/_lib/sim-validate.js';
import { createExportUsdHandler } from '../api/forge/export-usd.js';

vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'creator-test-user' }),
}));

const KEY = 'worker-secret';
const TASK = 'b'.repeat(40);
const CHECK = 'c'.repeat(40);
const USD = `https://storage.googleapis.com/three-ws-avatar-reconstructions/usd/${TASK}/asset.usd`;
const SIM_STAGES = ['fetching', 'physics', 'sensors', 'uploading'];

const PASSED = {
	checker: 'threews.sim.check.v1',
	status: 'passed',
	label: 'box',
	physics: {
		status: 'passed',
		agreement: true,
		verdicts: { ovphysx: true, newton: true },
		causes: [],
		advice: [],
		seed: 0,
		engines: {
			ovphysx: { status: 'ran', name: 'ovphysx', version: '0.8.1', passed: true, drops: 7, drops_passed: 7, causes: [] },
			newton: { status: 'ran', name: 'newton', version: '1.8.0', passed: true, drops: 7, drops_passed: 7, causes: [] },
		},
	},
	sensors: { status: 'passed', causes: [], expected_label: 'box', views: 8, views_with_label: 8, labels_seen: ['box', 'ground'] },
	seconds: 41.2,
};

const sim = { requests: [], mode: 'walk', step: 0 };

function checkRecord(status, stage, extra = {}) {
	return { check_id: CHECK, status, stage, stages: SIM_STAGES, checker: 'threews.sim.check.v1', ...extra };
}

function listen(handler) {
	return new Promise((resolve) => {
		const server = createServer(handler);
		server.listen(0, '127.0.0.1', () => resolve(server));
	});
}

function readBody(req) {
	return new Promise((resolve) => {
		let raw = '';
		req.on('data', (c) => (raw += c));
		req.on('end', () => resolve(raw));
	});
}

function send(res, status, body) {
	res.writeHead(status, { 'content-type': 'application/json' });
	res.end(JSON.stringify(body));
}

async function simHandler(req, res) {
	const raw = await readBody(req);
	if (req.headers.authorization !== `Bearer ${KEY}`) return send(res, 401, { detail: 'invalid API key' });
	if (req.method !== 'POST' || req.url !== '/check') return send(res, 404, { detail: 'not found' });
	sim.requests.push(JSON.parse(raw));
	if (sim.mode === 'down') return send(res, 503, { detail: 'unavailable' });
	if (sim.mode === 'slow') return setTimeout(() => send(res, 202, checkRecord('queued', 'queued')), 400);
	if (sim.mode === 'error') return send(res, 200, checkRecord('error', 'physics', { error: 'not a USD layer' }));
	sim.step += 1;
	if (sim.step === 1) return send(res, 202, checkRecord('queued', 'queued'));
	if (sim.step === 2) return send(res, 202, checkRecord('running', 'physics'));
	return send(
		res,
		200,
		checkRecord('done', 'done', {
			simulation: PASSED,
			files: { simulation: `https://storage.googleapis.com/b/sim/${CHECK}/simulation.json` },
		}),
	);
}

async function usdHandler(req, res) {
	await readBody(req);
	if (req.headers.authorization !== `Bearer ${KEY}`) return send(res, 401, { detail: 'invalid API key' });
	if (req.method === 'GET' && req.url === `/tasks/${TASK}`) {
		return send(res, 200, {
			task_id: TASK,
			status: 'done',
			stage: 'done',
			stages: ['fetching', 'uploading'],
			exporter: 'three.ws-usd-export/1',
			files: { usd: USD, usdz: USD.replace('.usd', '.usdz') },
			summary: { label: 'box', mass_kg: 4 },
		});
	}
	return send(res, 404, { detail: 'not found' });
}

let simServer;
let usdServer;
let apiServer;
let simBase;
let apiBase;
let simConfigured = true;

const config = () => ({ base: simBase, key: KEY });
const doneJob = { job: TASK, status: 'done', files: { usd: USD } };

beforeAll(async () => {
	simServer = await listen(simHandler);
	usdServer = await listen(usdHandler);
	simBase = `http://127.0.0.1:${simServer.address().port}`;
	const usdBase = `http://127.0.0.1:${usdServer.address().port}`;
	const handler = createExportUsdHandler({
		config: () => ({ base: usdBase, key: KEY }),
		simConfig: () => (simConfigured ? { base: simBase, key: KEY } : { base: '', key: '' }),
	});
	apiServer = await listen((req, res) => handler(req, res));
	apiBase = `http://127.0.0.1:${apiServer.address().port}/api/forge/export-usd`;
});

afterAll(async () => {
	for (const s of [apiServer, usdServer, simServer]) await new Promise((r) => s.close(r));
});

beforeEach(() => {
	sim.requests = [];
	sim.mode = 'walk';
	sim.step = 0;
	simConfigured = true;
});

describe('toSimulation', () => {
	it('labels a running check with its stage and progress', () => {
		expect(toSimulation(checkRecord('running', 'sensors'))).toEqual({
			status: 'pending',
			check: CHECK,
			stage: 'sensors',
			stage_label: SIM_STAGE_LABELS.sensors,
			progress: 0.5,
		});
	});

	it('carries the verdicts, engines and report link of a finished check', () => {
		const out = toSimulation(checkRecord('done', 'done', { simulation: PASSED, files: { simulation: 'https://x/simulation.json' } }));
		expect(out).toMatchObject({
			status: 'passed',
			checker: 'threews.sim.check.v1',
			label: 'box',
			report: 'https://x/simulation.json',
		});
		expect(out.physics.engines.ovphysx.drops_passed).toBe(7);
		expect(out.sensors.views_with_label).toBe(8);
	});

	it('never passes the check wall time on (it includes NVIDIA engine run time)', () => {
		const out = toSimulation(checkRecord('done', 'done', { simulation: PASSED }));
		expect(out).not.toHaveProperty('seconds');
		expect(JSON.stringify(out)).not.toContain('41.2');
	});

	it('says the export is fine when the check itself errored', () => {
		const out = toSimulation(checkRecord('error', 'physics', { error: 'not a USD layer' }));
		expect(out.status).toBe('error');
		expect(out.message).toMatch(/export itself is complete/);
		expect(out.detail).toBe('not a USD layer');
	});
});

describe('checkSimulation', () => {
	it('does nothing until the export is finished with a USD file', async () => {
		expect(await checkSimulation({ job: TASK, status: 'running' }, { config })).toBeNull();
		expect(await checkSimulation({ job: TASK, status: 'done', files: { usdz: USD } }, { config })).toBeNull();
		expect(sim.requests).toHaveLength(0);
	});

	it('reports a server without the service as unavailable, not as an error', async () => {
		const out = await checkSimulation(doneJob, { config: () => ({ base: '', key: '' }) });
		expect(out).toMatchObject({ status: 'unavailable', reason: 'not_configured' });
	});

	it('asks for the exported asset.usd with the export id and walks to the verdict', async () => {
		const first = await checkSimulation(doneJob, { config });
		expect(sim.requests[0]).toEqual({ usd_url: USD, export_task_id: TASK });
		expect(first).toMatchObject({ status: 'pending', stage: 'queued' });
		expect((await checkSimulation(doneJob, { config })).stage_label).toBe(SIM_STAGE_LABELS.physics);
		const done = await checkSimulation(doneJob, { config });
		expect(done.status).toBe('passed');
		expect(done.physics.verdicts).toEqual({ ovphysx: true, newton: true });
	});

	it('turns a check that errored into a state', async () => {
		sim.mode = 'error';
		expect((await checkSimulation(doneJob, { config })).status).toBe('error');
	});

	it('reads a slow first answer (a GPU service starting from zero) as pending', async () => {
		sim.mode = 'slow';
		const out = await checkSimulation(doneJob, { config, timeoutMs: 100 });
		expect(out).toMatchObject({ status: 'pending', stage: 'starting', stage_label: SIM_STAGE_LABELS.starting });
	});

	it('reports an outage as unavailable without throwing', async () => {
		sim.mode = 'down';
		const out = await checkSimulation(doneJob, { config });
		expect(out).toMatchObject({ status: 'unavailable', reason: 'worker_unavailable' });
		expect(out.message).toMatch(/export is complete/);
	});
});

describe('GET /api/forge/export-usd', () => {
	it('attaches the simulation field to a finished export', async () => {
		const r = await fetch(`${apiBase}?job=${TASK}`);
		expect(r.status).toBe(200);
		const job = await r.json();
		expect(job.status).toBe('done');
		expect(job.files.usd).toBe(USD);
		expect(job.simulation).toMatchObject({ status: 'pending', stage: 'queued' });
		expect(sim.requests[0].usd_url).toBe(USD);
	});

	it('still returns the finished export when the check service is not configured', async () => {
		simConfigured = false;
		const job = await (await fetch(`${apiBase}?job=${TASK}`)).json();
		expect(job.status).toBe('done');
		expect(job.simulation.reason).toBe('not_configured');
		expect(sim.requests).toHaveLength(0);
	});
});
