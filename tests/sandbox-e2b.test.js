// The `e2b` sandbox backend (api/_lib/sandbox/backends.js) and the failover
// between the two cloud backends.
//
// The E2B SDK is replaced by a fake microVM whose /tmp is a temp directory and
// whose commands run on this host, so the backend's real code drives the real
// in-VM entry point (workers/sandbox-runner/exec-cli.mjs) and the real runner
// (execute.mjs, exec-core.js). Only Firecracker and E2B's API are not real.
// The end-to-end cases need Linux namespace isolation, probed the same way the
// runner does; without it they are not applicable.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const sdk = vi.hoisted(() => ({ create: null, calls: [] }));
vi.mock('e2b', () => ({
	ALL_TRAFFIC: '0.0.0.0/0',
	Sandbox: {
		create: (...args) => {
			sdk.calls.push(args);
			return sdk.create(...args);
		},
	},
}));

const { detectIsolation } = await import('../api/_lib/sandbox/exec-core.js');
const { limitsFor, priceExecution, maxExecutionCost } = await import('../api/_lib/sandbox/limits.js');
const { SandboxError } = await import('../api/_lib/sandbox/store.js');
const { BACKENDS, backendStatus, chooseBackend, e2bBridgeOriginProblem, e2bCreateOptions, e2bFailure, failoverFor, lineSplitter } = await import(
	'../api/_lib/sandbox/backends.js'
);

const KEYS = ['SANDBOX_RUNNER_URL', 'SANDBOX_RUNNER_TOKEN', 'SANDBOX_LOCAL', 'SANDBOX_DOCKER', 'E2B_API_KEY', 'SANDBOX_E2B_TEMPLATE', 'SANDBOX_BRIDGE_ORIGIN'];
let saved;
beforeEach(() => {
	saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
	for (const k of KEYS) delete process.env[k];
	process.env.SANDBOX_BRIDGE_ORIGIN = 'https://three.ws';
	sdk.calls = [];
	sdk.create = null;
});
afterEach(() => {
	for (const k of KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

const named = (name, message = name) => Object.assign(new Error(message), { name });
const BRIDGE = { url: 'https://three.ws/api/sandbox/bridge', token: 'bridge-token' };
const noWorkspace = { load: async () => [], gcs: null };

/**
 * A fake E2B sandbox: files under /tmp land in a temp directory, and
 * commands.run spawns the command on this host with /app mapped to the repo.
 */
async function localVm({ exitCode = null, script = null } = {}) {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'e2b-fake-'));
	const map = (p) => (p.startsWith('/tmp/') ? path.join(root, p.slice(5)) : p.startsWith('/app/') ? path.join(ROOT, p.slice(5)) : p);
	const vm = {
		root,
		writes: [],
		killed: 0,
		files: {
			async write(a, b, opts) {
				const list = Array.isArray(a) ? a : [{ path: a, data: b }];
				for (const f of list) {
					let data = typeof f.data === 'string' ? Buffer.from(f.data) : Buffer.from(await f.data.arrayBuffer());
					// The job file names the input dir by its in-VM path.
					if (f.path === '/tmp/three-ws-job.json') {
						const j = JSON.parse(data.toString());
						if (j.inputDir) j.inputDir = map(j.inputDir);
						data = Buffer.from(JSON.stringify(j));
					}
					vm.writes.push({ path: f.path, user: (Array.isArray(a) ? b : opts)?.user });
					await fs.mkdir(path.dirname(map(f.path)), { recursive: true });
					await fs.writeFile(map(f.path), data);
				}
			},
			async read(p, opts) {
				expect(opts).toMatchObject({ format: 'bytes', user: 'root' });
				return new Uint8Array(await fs.readFile(map(p)));
			},
		},
		commands: {
			run(cmd, opts) {
				vm.command = { cmd, opts };
				const [bin, ...args] = cmd.split(' ');
				const child = script ? spawn('node', ['-e', script]) : spawn(bin, args.map(map), { cwd: ROOT, env: { ...process.env, SANDBOX_JOBS_DIR: path.join(root, 'jobs') } });
				child.stdout.on('data', (c) => opts.onStdout?.(c.toString()));
				child.stderr.on('data', (c) => opts.onStderr?.(c.toString()));
				return new Promise((resolve, reject) => {
					child.on('exit', (code) => {
						const c = exitCode ?? code;
						if (c === 0) resolve({ exitCode: 0 });
						else reject(Object.assign(named('CommandExitError', `exit ${c}`), { exitCode: c }));
					});
				});
			},
		},
		async kill() {
			vm.killed++;
			await fs.rm(root, { recursive: true, force: true });
		},
	};
	return vm;
}

describe('e2b helpers', () => {
	it('accepts only a public https bridge origin', () => {
		expect(e2bBridgeOriginProblem('https://three.ws')).toBeNull();
		expect(e2bBridgeOriginProblem('http://three.ws')).toMatch(/https/);
		for (const o of ['https://localhost:3000', 'https://10.0.0.4', 'https://192.168.1.2', 'https://172.20.0.1', 'https://api.internal', 'https://box.local', 'https://169.254.169.254']) {
			expect(e2bBridgeOriginProblem(o)).toMatch(/not reachable/);
		}
		expect(e2bBridgeOriginProblem('not a url')).toMatch(/not a URL/);
	});

	it('denies all egress but the bridge host, and caps the sandbox life at the wall cap plus grace', () => {
		const limits = limitsFor('pro', { timeoutSeconds: 30 });
		const o = e2bCreateOptions({ limits, bridgeUrl: BRIDGE.url, apiKey: 'k', allTraffic: '0.0.0.0/0' });
		expect(o.network).toEqual({ allowOut: ['three.ws'], denyOut: ['0.0.0.0/0'] });
		expect(o.secure).toBe(true);
		expect(o.apiKey).toBe('k');
		expect(o.timeoutMs).toBe(30_000 + 90_000);
		expect(o.metadata).toEqual({ service: 'three-ws-sandbox', size: limits.size, plan: 'pro' });
	});

	it('maps SDK failures to platform errors, the retryable ones as pre-start failures', () => {
		expect(e2bFailure(named('AuthenticationError'), 't')).toMatchObject({ status: 503, code: 'e2b_auth' });
		expect(e2bFailure(named('RateLimitError'), 't')).toMatchObject({ status: 503, code: 'runner_busy' });
		expect(e2bFailure(named('TemplateNotFoundError'), 'three-ws-sandbox-s')).toMatchObject({ code: 'e2b_template', message: expect.stringMatching(/three-ws-sandbox-s.*sandbox:e2b:template/) });
		expect(e2bFailure(named('NotFoundError', 'template xyz not found'), 't')).toMatchObject({ code: 'e2b_template' });
		expect(e2bFailure(named('NotEnoughSpaceError'), 't')).toMatchObject({ status: 507, code: 'e2b_space' });
		expect(e2bFailure(new Error('ECONNRESET'), 't')).toMatchObject({ status: 502, code: 'runner_unreachable' });
	});

	it('splits a chunked stream into whole lines', () => {
		const got = [];
		const s = lineSplitter((l) => got.push(l));
		s.push('{"a":');
		s.push('1}\n\n{"b"');
		s.push(':2}\n{"c":3}');
		expect(got).toEqual(['{"a":1}', '{"b":2}']);
		s.flush();
		expect(got).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
	});
});

describe('e2b availability, choice and failover', () => {
	it('is listed, and unavailable until E2B_API_KEY is set with a public bridge origin', () => {
		expect(backendStatus().map((s) => s.id)).toEqual(['cloudrun', 'e2b', 'docker', 'local']);
		expect(BACKENDS.e2b.unavailableReason()).toMatch(/E2B_API_KEY/);
		process.env.E2B_API_KEY = 'e2b_test';
		expect(BACKENDS.e2b.available()).toBe(true);
		process.env.SANDBOX_BRIDGE_ORIGIN = 'http://localhost:3000';
		expect(BACKENDS.e2b.available()).toBe(false);
		expect(BACKENDS.e2b.unavailableReason()).toMatch(/https/);
	});

	it('is the default when the cloud runner is not configured, and second to it otherwise', () => {
		process.env.E2B_API_KEY = 'e2b_test';
		expect(chooseBackend().id).toBe('e2b');
		process.env.SANDBOX_RUNNER_URL = 'https://runner-{size}.example.test';
		process.env.SANDBOX_RUNNER_TOKEN = 't';
		expect(chooseBackend().id).toBe('cloudrun');
		expect(chooseBackend({ preferred: 'e2b' }).id).toBe('e2b');
	});

	it('moves a run pinned to a cloud backend that is down to the other cloud backend', () => {
		process.env.E2B_API_KEY = 'e2b_test';
		expect(chooseBackend({ pinned: 'cloudrun' }).id).toBe('e2b');
		delete process.env.E2B_API_KEY;
		process.env.SANDBOX_RUNNER_URL = 'https://runner.example.test';
		process.env.SANDBOX_RUNNER_TOKEN = 't';
		expect(chooseBackend({ pinned: 'e2b' }).id).toBe('cloudrun');
		process.env.SANDBOX_DOCKER = '1';
		delete process.env.SANDBOX_RUNNER_URL;
		expect(() => chooseBackend({ pinned: 'cloudrun' })).toThrow(expect.objectContaining({ code: 'backend_unavailable' }));
	});

	it('fails over only on a failure before the program started, and only between cloud backends', () => {
		process.env.E2B_API_KEY = 'e2b_test';
		process.env.SANDBOX_RUNNER_URL = 'https://runner.example.test';
		process.env.SANDBOX_RUNNER_TOKEN = 't';
		const err = (code) => new SandboxError(502, code, code);
		for (const code of ['runner_unreachable', 'runner_unavailable', 'runner_busy', 'runner_auth', 'runner_unconfigured']) {
			expect(failoverFor(BACKENDS.cloudrun, err(code))?.id).toBe('e2b');
		}
		expect(failoverFor(BACKENDS.e2b, err('e2b_auth'))?.id).toBe('cloudrun');
		expect(failoverFor(BACKENDS.e2b, err('e2b_template'))?.id).toBe('cloudrun');
		// The program may have run: never run it twice.
		expect(failoverFor(BACKENDS.cloudrun, err('runner_stream'))).toBeNull();
		expect(failoverFor(BACKENDS.e2b, err('runner_error'))).toBeNull();
		expect(failoverFor(BACKENDS.cloudrun, new Error('runner_unreachable'))).toBeNull();
		expect(failoverFor(BACKENDS.local, err('runner_unreachable'))).toBeNull();
		delete process.env.E2B_API_KEY;
		expect(failoverFor(BACKENDS.cloudrun, err('runner_unreachable'))).toBeNull();
	});

	it('is priced like the cloud runner; self-run backends cost nothing', () => {
		const limits = limitsFor('pro');
		expect(priceExecution({ backend: 'e2b', wallMs: 12_000, limits })).toBe(priceExecution({ backend: 'cloudrun', wallMs: 12_000, limits }));
		expect(priceExecution({ backend: 'e2b', wallMs: 12_000, limits })).toBeGreaterThan(0);
		expect(maxExecutionCost('e2b', limits)).toBe(maxExecutionCost('cloudrun', limits));
		expect(priceExecution({ backend: 'local', wallMs: 12_000, limits })).toBe(0);
		expect(priceExecution({ backend: 'docker', wallMs: 12_000, limits })).toBe(0);
	});
});

describe('e2b run: failures', () => {
	beforeEach(() => {
		process.env.E2B_API_KEY = 'e2b_test';
	});
	const limits = limitsFor('free', { timeoutSeconds: 10 });
	const job = { kind: 'code', language: 'python', code: 'print(1)' };

	it('refuses with a pre-start error when unconfigured', async () => {
		delete process.env.E2B_API_KEY;
		await expect(BACKENDS.e2b.run({ job, workspace: noWorkspace, limits, bridge: BRIDGE })).rejects.toMatchObject({ code: 'runner_unconfigured' });
	});

	it('reports a refused key as e2b_auth without leaving a sandbox behind', async () => {
		sdk.create = async () => {
			throw named('AuthenticationError', 'invalid key');
		};
		await expect(BACKENDS.e2b.run({ job, workspace: noWorkspace, limits, bridge: BRIDGE })).rejects.toMatchObject({ code: 'e2b_auth' });
		expect(sdk.calls[0][0]).toBe('three-ws-sandbox-s');
		expect(sdk.calls[0][1]).toMatchObject({ apiKey: 'e2b_test', network: { allowOut: ['three.ws'], denyOut: ['0.0.0.0/0'] } });
	});

	it('uses SANDBOX_E2B_TEMPLATE with the size substituted', async () => {
		process.env.SANDBOX_E2B_TEMPLATE = 'custom-{size}-v2';
		sdk.create = async () => {
			throw named('TemplateNotFoundError', 'no such template');
		};
		await expect(BACKENDS.e2b.run({ job, workspace: noWorkspace, limits: limitsFor('pro'), bridge: BRIDGE })).rejects.toMatchObject({ code: 'e2b_template' });
		expect(sdk.calls[0][0]).toBe(`custom-${limitsFor('pro').size}-v2`);
	});

	it('surfaces an error event from the runner and kills the sandbox', async () => {
		const vm = await localVm({ script: `process.stdout.write(JSON.stringify({type:'error',status:503,code:'no_isolation',message:'cannot isolate'})+'\\n')` });
		sdk.create = async () => vm;
		await expect(BACKENDS.e2b.run({ job, workspace: noWorkspace, limits, bridge: BRIDGE })).rejects.toMatchObject({ status: 503, code: 'no_isolation' });
		expect(vm.killed).toBe(1);
	});

	it('reports a runner that crashed without a result, with its stderr', async () => {
		const vm = await localVm({ script: `process.stderr.write('SyntaxError: boom'); process.exit(1)` });
		sdk.create = async () => vm;
		await expect(BACKENDS.e2b.run({ job, workspace: noWorkspace, limits, bridge: BRIDGE })).rejects.toMatchObject({ code: 'runner_stream', message: expect.stringMatching(/SyntaxError: boom/) });
		expect(vm.killed).toBe(1);
	});

	it('returns a killed result and kills the sandbox when aborted mid-run', async () => {
		const vm = await localVm({ script: `process.stdout.write(JSON.stringify({type:'started',isolation:'root'})+'\\n'); setTimeout(()=>{}, 30000)` });
		const run = vm.commands.run;
		const ac = new AbortController();
		vm.commands.run = (cmd, opts) => {
			const p = run(cmd, opts);
			setTimeout(() => ac.abort(new Error('owner pressed stop')), 200);
			// The real SDK rejects the command when its sandbox is killed.
			return Promise.race([p, new Promise((_, rej) => ac.signal.addEventListener('abort', () => rej(named('SandboxError', 'sandbox was killed'))))]);
		};
		sdk.create = async () => vm;
		const r = await BACKENDS.e2b.run({ job, workspace: noWorkspace, limits, bridge: BRIDGE, signal: ac.signal });
		expect(r).toMatchObject({ killed: true, exitCode: null });
		expect(vm.killed).toBe(1);
	});
});

const isolation = detectIsolation();

describe.skipIf(!isolation.mode)('e2b run: end to end through exec-cli.mjs', () => {
	beforeEach(() => {
		process.env.E2B_API_KEY = 'e2b_test';
	});

	it('uploads the workspace, streams output, and returns the files the program changed', async () => {
		const vm = await localVm();
		sdk.create = async () => vm;
		const out = [];
		const r = await BACKENDS.e2b.run({
			job: {
				kind: 'code',
				language: 'python',
				code: 'import os\nprint("read:", open("data/in.txt").read())\nopen("out.txt", "w").write("made in the vm")\nos.remove("gone.txt")\n',
			},
			workspace: {
				gcs: null,
				load: async () => [
					{ path: 'data/in.txt', data: Buffer.from('hello workspace') },
					{ path: 'gone.txt', data: Buffer.from('x') },
				],
			},
			limits: limitsFor('free', { timeoutSeconds: 20 }),
			bridge: BRIDGE,
			onOutput: (stream, chunk) => out.push([stream, chunk.toString()]),
		});
		expect(r.exitCode).toBe(0);
		expect(r.stdout.text).toContain('read: hello workspace');
		expect(out.some(([s, t]) => s === 'stdout' && t.includes('read: hello workspace'))).toBe(true);
		expect(r.files.find((f) => f.path === 'out.txt')?.data.toString()).toBe('made in the vm');
		expect(r.deleted).toContain('gone.txt');
		expect(r.isolation).toBe(`e2b+${isolation.mode}`);
		// Uploads and the job file are written as root; the command runs as root
		// (exec-core drops the program to an unprivileged uid inside).
		expect(vm.writes.map((w) => w.path)).toEqual(['/tmp/three-ws-input/data/in.txt', '/tmp/three-ws-input/gone.txt', '/tmp/three-ws-job.json']);
		expect(vm.writes.every((w) => w.user === 'root')).toBe(true);
		expect(vm.command.cmd).toBe('node /app/workers/sandbox-runner/exec-cli.mjs /tmp/three-ws-job.json /tmp/three-ws-result.json');
		expect(vm.command.opts).toMatchObject({ user: 'root', cwd: '/app' });
		expect(vm.killed).toBe(1);
	}, 30_000);

	it('removes the job file (it holds the bridge token) and the inputs before the program runs', async () => {
		const vm = await localVm();
		const exists = (p) =>
			fs.access(path.join(vm.root, p)).then(
				() => true,
				() => false,
			);
		const seen = {};
		const kill = vm.kill;
		vm.kill = async () => {
			seen.job = await exists('three-ws-job.json');
			seen.input = await exists('three-ws-input');
			seen.result = await exists('three-ws-result.json');
			return kill();
		};
		sdk.create = async () => vm;
		const r = await BACKENDS.e2b.run({
			job: { kind: 'code', language: 'python', code: 'print(open("a.txt").read())\n' },
			workspace: { gcs: null, load: async () => [{ path: 'a.txt', data: Buffer.from('a') }] },
			limits: limitsFor('free', { timeoutSeconds: 20 }),
			bridge: BRIDGE,
		});
		expect(r.exitCode).toBe(0);
		expect(r.stdout.text.trim()).toBe('a');
		expect(seen).toEqual({ job: false, input: false, result: true });
	}, 30_000);
});
