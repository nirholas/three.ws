// CAD Forge's E2B builder (api/_lib/cad/e2b-builder.js), the in-VM client it
// runs (workers/cad-forge/e2b_build.py) and the failover between builders in
// buildProgram (api/_lib/cad/forge.js).
//
// The E2B SDK is replaced by a fake microVM: files under /tmp land in a temp
// directory and commands run on this host with /app mapped to
// workers/cad-forge, so the builder's real code drives the real Python client.
// The worker the client calls is a local HTTP server answering like the
// cad-forge /build route; the real worker and kernel are proved against E2B by
// `npm run cad:e2b:template` (its smoke build) once a team key exists.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { buildOnE2B, cadE2bCreateFailure, cadE2bCreateOptions, cadE2bTemplate } from '../api/_lib/cad/e2b-builder.js';
import { CadForgeError, buildProgram, cadBuilderOrder, cadWorkerConfigured, forgeDesign } from '../api/_lib/cad/forge.js';
import { builtStepText } from '../src/cad/builder-label.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = path.join(ROOT, 'workers/cad-forge');
const KEYS = ['E2B_API_KEY', 'CAD_FORGE_E2B', 'CAD_FORGE_E2B_TEMPLATE', 'CAD_FORGE_BUILDERS', 'GCP_CAD_FORGE_URL', 'CAD_FORGE_KEY', 'GCP_RECONSTRUCTION_KEY'];
const VERDICT = { ok: true, metrics: { size_mm: [40, 20, 5], valid: true, solids: 1 }, adjustments: [], artifacts: { glb: 'Z2xURg==' }, seccomp: true, elapsed_s: 0.05 };
const named = (name, message = name) => Object.assign(new Error(message), { name });

let saved;
let tmp;
beforeEach(async () => {
	saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
	for (const k of KEYS) delete process.env[k];
	tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-e2b-'));
});
afterEach(async () => {
	for (const k of KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
	await fs.rm(tmp, { recursive: true, force: true });
});

/** A stand-in for the cad-forge worker's /build route on a random loopback port. */
async function fakeWorker({ key, respond }) {
	const seen = [];
	const server = http.createServer((req, res) => {
		let body = '';
		req.on('data', (c) => (body += c));
		req.on('end', () => {
			seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
			if (req.headers.authorization !== `Bearer ${key}`) {
				res.writeHead(401, { 'content-type': 'application/json' }).end('{"detail":"invalid bearer token"}');
				return;
			}
			const { status = 200, json } = respond(seen.length);
			res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
		});
	});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((r) => server.close(r)) };
}

/**
 * A fake E2B SDK. /tmp paths live under `tmp`; commands.run spawns the command
 * here with /app mapped to workers/cad-forge and the client pointed at the
 * fake worker and the temp key file. A non-zero exit rejects with a
 * CommandExitError, as the real SDK does.
 */
function fakeSdk({ workerUrl, keyFile, created = [] }) {
	const local = (p) => (p.startsWith('/tmp/') ? path.join(tmp, p.slice(5)) : p);
	return {
		ALL_TRAFFIC: '0.0.0.0/0',
		created,
		Sandbox: {
			create: async (template, opts) => {
				const sbx = {
					killed: false,
					files: {
						write: (p, data) => fs.writeFile(local(p), data),
						read: async (p, opts2) => {
							const buf = await fs.readFile(local(p));
							return opts2?.format === 'bytes' ? new Uint8Array(buf) : buf.toString('utf8');
						},
					},
					commands: {
						run: (cmd, opts2) =>
							new Promise((resolve, reject) => {
								const argv = cmd.split(' ').map((a) => a.replace(/^\/app\//, `${APP}/`));
								const child = spawn(argv[0], argv.slice(1), {
									cwd: APP,
									env: {
										PATH: process.env.PATH,
										CAD_FORGE_LOCAL_URL: workerUrl,
										CAD_FORGE_KEY_FILE: keyFile,
										CAD_FORGE_JOB: local('/tmp/cad-job.json'),
										CAD_FORGE_RESULT: local('/tmp/cad-result.json'),
										CAD_FORGE_STARTUP_WAIT_S: '2',
									},
								});
								let stdout = '';
								let stderr = '';
								child.stdout.on('data', (c) => (stdout += c));
								child.stderr.on('data', (c) => (stderr += c));
								const timer = setTimeout(() => child.kill('SIGKILL'), opts2?.timeoutMs ?? 30_000);
								child.on('close', (code) => {
									clearTimeout(timer);
									if (code === 0) resolve({ exitCode: 0, stdout, stderr });
									else reject(Object.assign(new Error(`exit ${code}`), { name: 'CommandExitError', exitCode: code, stdout, stderr }));
								});
							}),
					},
					kill: async () => {
						sbx.killed = true;
					},
				};
				created.push({ template, opts, sbx });
				return sbx;
			},
		},
	};
}

async function keyFile(key = 'in-vm-key') {
	const file = path.join(tmp, 'key');
	await fs.writeFile(file, `${key}\n`, { mode: 0o600 });
	return file;
}

describe('E2B builder: one microVM per CAD build', () => {
	it('creates the VM with no egress and no reachable ports', () => {
		expect(cadE2bCreateOptions({ apiKey: 'k', allTraffic: '0.0.0.0/0' })).toEqual({
			apiKey: 'k',
			timeoutMs: 150_000,
			metadata: { service: 'three-ws-cad-forge' },
			network: { denyOut: ['0.0.0.0/0'], allowPublicTraffic: false, exposeLocalhostPorts: false },
		});
		expect(cadE2bTemplate()).toBe('three-ws-cad-forge');
		process.env.CAD_FORGE_E2B_TEMPLATE = 'cad-staging';
		expect(cadE2bTemplate()).toBe('cad-staging');
	});

	it('runs the real in-VM client against the worker and returns its verdict', async () => {
		process.env.E2B_API_KEY = 'team-key';
		const worker = await fakeWorker({ key: 'in-vm-key', respond: () => ({ json: VERDICT }) });
		try {
			const sdk = fakeSdk({ workerUrl: worker.url, keyFile: await keyFile() });
			const v = await buildOnE2B('from build123d import *\nresult = Box(40, 20, 5)\n', { sdk });
			expect(v).toMatchObject({ ...VERDICT, builder: 'e2b' });
			expect(v.builder_ms).toBeGreaterThanOrEqual(0);
			expect(worker.seen).toEqual([{ method: 'POST', url: '/build', auth: 'Bearer in-vm-key', body: { code: 'from build123d import *\nresult = Box(40, 20, 5)\n' } }]);
			const [{ template, opts, sbx }] = sdk.created;
			expect(template).toBe('three-ws-cad-forge');
			expect(opts.apiKey).toBe('team-key');
			expect(sbx.killed).toBe(true);
		} finally {
			await worker.close();
		}
	});

	it('passes a failing program back as a verdict, not a builder error', async () => {
		process.env.E2B_API_KEY = 'team-key';
		const rejected = { ok: false, error: { kind: 'runtime', message: 'ValueError: bad fillet', line: 4 }, log: '', elapsed_s: 0.2 };
		const worker = await fakeWorker({ key: 'in-vm-key', respond: () => ({ json: rejected }) });
		try {
			const v = await buildOnE2B('x', { sdk: fakeSdk({ workerUrl: worker.url, keyFile: await keyFile() }) });
			expect(v).toMatchObject({ ...rejected, builder: 'e2b' });
		} finally {
			await worker.close();
		}
	});

	it('waits out a worker that is still refilling its warm pool', async () => {
		process.env.E2B_API_KEY = 'team-key';
		const worker = await fakeWorker({ key: 'in-vm-key', respond: (n) => (n === 1 ? { status: 503, json: { detail: 'starting' } } : { json: VERDICT }) });
		try {
			const v = await buildOnE2B('x', { sdk: fakeSdk({ workerUrl: worker.url, keyFile: await keyFile() }) });
			expect(v.ok).toBe(true);
			expect(worker.seen).toHaveLength(2);
		} finally {
			await worker.close();
		}
	});

	it('reports a worker that refuses the key as a builder failure and still kills the VM', async () => {
		process.env.E2B_API_KEY = 'team-key';
		const worker = await fakeWorker({ key: 'the-real-key', respond: () => ({ json: VERDICT }) });
		try {
			const sdk = fakeSdk({ workerUrl: worker.url, keyFile: await keyFile('a-wrong-key') });
			const err = await buildOnE2B('x', { sdk }).catch((e) => e);
			expect(err).toBeInstanceOf(CadForgeError);
			expect(err).toMatchObject({ code: 'builder_failed', status: 503 });
			expect(err.detail).toMatch(/^e2b client exit 3: worker answered 401/);
			expect(sdk.created[0].sbx.killed).toBe(true);
		} finally {
			await worker.close();
		}
	});

	it('reports a worker that never answers with exit 4', async () => {
		process.env.E2B_API_KEY = 'team-key';
		const sdk = fakeSdk({ workerUrl: 'http://127.0.0.1:9', keyFile: await keyFile() });
		const err = await buildOnE2B('x', { sdk }).catch((e) => e);
		expect(err).toMatchObject({ code: 'builder_failed' });
		expect(err.detail).toMatch(/^e2b client exit 4: worker did not answer/);
	});

	it('maps create failures to the errors the CAD routes report', () => {
		expect(cadE2bCreateFailure(named('AuthenticationError'), 't')).toMatchObject({ code: 'builder_failed', status: 503 });
		expect(cadE2bCreateFailure(named('NotFoundError', 'template t not found'), 't').detail).toMatch(/npm run cad:e2b:template/);
		expect(cadE2bCreateFailure(named('RateLimitError'), 't')).toMatchObject({ code: 'builder_busy' });
		expect(cadE2bCreateFailure(new Error('socket hang up'), 't')).toMatchObject({ code: 'builder_unreachable' });
	});

	it('is off without a key, and when CAD_FORGE_E2B=0', async () => {
		expect(await buildOnE2B('x').catch((e) => e.code)).toBe('unconfigured');
		process.env.E2B_API_KEY = 'team-key';
		process.env.CAD_FORGE_E2B = '0';
		expect(await buildOnE2B('x').catch((e) => e.code)).toBe('unconfigured');
	});
});

describe('buildProgram: Cloud Run and E2B fail over to each other', () => {
	const ok = (body) => async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
	const down = async () => {
		throw new TypeError('fetch failed');
	};
	const e2bVerdict = async () => ({ ...VERDICT, builder: 'e2b', builder_ms: 900 });

	function bothConfigured() {
		process.env.GCP_CAD_FORGE_URL = 'https://cad-forge.example.run.app/';
		process.env.CAD_FORGE_KEY = 'worker-key';
		process.env.E2B_API_KEY = 'team-key';
	}

	it('lists only configured builders, in CAD_FORGE_BUILDERS order', () => {
		expect(cadBuilderOrder()).toEqual([]);
		expect(cadWorkerConfigured()).toBe(false);
		process.env.E2B_API_KEY = 'team-key';
		expect(cadBuilderOrder()).toEqual(['e2b']);
		expect(cadWorkerConfigured()).toBe(true);
		bothConfigured();
		expect(cadBuilderOrder()).toEqual(['cloudrun', 'e2b']);
		process.env.CAD_FORGE_BUILDERS = 'e2b, cloudrun, e2b, bogus';
		expect(cadBuilderOrder()).toEqual(['e2b', 'cloudrun']);
		process.env.CAD_FORGE_BUILDERS = 'cloudrun';
		expect(cadBuilderOrder()).toEqual(['cloudrun']);
	});

	it('uses Cloud Run first and labels the verdict', async () => {
		bothConfigured();
		let calls = 0;
		const v = await buildProgram('x', { fetchImpl: ok(VERDICT), e2bImpl: async () => calls++ });
		expect(v).toMatchObject({ ...VERDICT, builder: 'cloudrun' });
		expect(calls).toBe(0);
	});

	it('moves to E2B when the Cloud Run worker is unreachable', async () => {
		bothConfigured();
		const v = await buildProgram('x', { fetchImpl: down, e2bImpl: e2bVerdict });
		expect(v).toMatchObject({ ok: true, builder: 'e2b' });
	});

	it('moves to E2B when the Cloud Run worker answers 503', async () => {
		bothConfigured();
		const v = await buildProgram('x', { fetchImpl: async () => new Response('billing disabled', { status: 503 }), e2bImpl: e2bVerdict });
		expect(v.builder).toBe('e2b');
	});

	it('never retries a program the kernel rejected', async () => {
		bothConfigured();
		const rejected = { ok: false, error: { kind: 'policy', message: 'import os is not allowed' } };
		let e2bCalls = 0;
		const v = await buildProgram('x', { fetchImpl: ok(rejected), e2bImpl: async () => e2bCalls++ });
		expect(v).toMatchObject({ ...rejected, builder: 'cloudrun' });
		expect(e2bCalls).toBe(0);
	});

	it('throws the last builder error when none can run the build', async () => {
		bothConfigured();
		const err = await buildProgram('x', {
			fetchImpl: down,
			e2bImpl: async () => {
				throw new CadForgeError('builder_busy', 'Every CAD builder is busy. Try again in a moment.', 503);
			},
		}).catch((e) => e);
		expect(err).toMatchObject({ code: 'builder_busy', status: 503 });
	});

	it('names the builder on the built stage the /cad page shows', async () => {
		const events = [];
		await forgeDesign({
			prompt: 'a plate',
			onEvent: (e) => events.push(e),
			writeImpl: async () => ({ code: 'from build123d import *\nresult = Box(1, 1, 1)\n', model: 'm', provider: 'p' }),
			buildImpl: e2bVerdict,
		});
		const built = events.find((e) => e.stage === 'built');
		expect(built).toEqual({ stage: 'built', attempt: 1, builder: 'e2b', builder_ms: 900 });
		expect(builtStepText(built)).toBe('Kernel accepted the solid (built in its own E2B microVM, 0.9 s)');
		expect(builtStepText({ stage: 'built', builder: 'cloudrun', builder_ms: 12_400 })).toBe('Kernel accepted the solid (built on our Cloud Run builder, 12 s)');
		expect(builtStepText({ stage: 'built' })).toBe('Kernel accepted the solid');
	});
});
