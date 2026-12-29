// The whole service: identity, start-up, the command line and the provisioning script.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fsPromises, { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

import { EVENT, audioStartEvent, audioStopEvent } from '../src/protocol.js';
import { claimPairingCode, loadIdentity, refreshHubToken, saveIdentity } from '../src/pairing.js';
import { createSatelliteService, refreshDelaySeconds } from '../src/server.js';
import { ROLE, verifyToken } from '../src/token.js';
import { cleanup, fakeHomeAssistant, openSocket, sleep, until } from './helpers.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

async function tempDir() {
	const dir = await mkdtemp(join(tmpdir(), 'satellite-'));
	cleanup(() => rm(dir, { recursive: true, force: true }));
	return dir;
}

function run(args, env = {}) {
	return new Promise((resolve) => {
		const child = spawn(process.execPath, args, { cwd: ROOT, env: { PATH: process.env.PATH, ...env } });
		cleanup(() => child.kill('SIGKILL'));
		let out = '';
		let err = '';
		child.stdout.on('data', (b) => { out += b; });
		child.stderr.on('data', (b) => { err += b; });
		child.on('close', (code) => resolve({ code, out, err }));
	});
}

async function startService(options) {
	const logged = [];
	const service = await createSatelliteService({
		pairingCode: null, name: 'Kitchen display', area: null, host: '127.0.0.1', wyomingPort: 0, viewerPort: 0, hub: true, local: false,
		log: (entry) => logged.push(entry),
		fetchImpl: () => assert.fail('no request expected'),
		...options,
	});
	cleanup(() => service.close());
	return { service, logged };
}

/** Start the command line and wait until it is ready. */
async function start(args, env = {}) {
	const child = spawn(process.execPath, ['src/index.js', '--wyoming-port', '0', '--viewer-port', '0', ...args], { cwd: ROOT, env });
	cleanup(() => child.kill('SIGKILL'));
	let out = '';
	child.stdout.on('data', (b) => { out += b; });
	await until(() => /satellite\.ready.*\n/.test(out), 10_000);
	return (event) => out.trim().split('\n').map((line) => JSON.parse(line)).find((entry) => entry.event === event);
}

/** A hub that writes down the tokens it is dialled with. */
async function dialledHub() {
	const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
	await once(server, 'listening');
	const tokens = [];
	server.on('connection', (ws, req) => tokens.push(new URL(req.url, 'http://x').searchParams.get('token')));
	cleanup(() => new Promise((resolve) => {
		for (const ws of server.clients) ws.terminate();
		server.close(resolve);
	}));
	return { tokens, identity: { ...PAIRED, hub_url: `ws://127.0.0.1:${server.address().port}`, hub_token: 'hub-token' } };
}

/** An HTTP server that writes down what it was sent. */
async function httpServer(answer) {
	const got = [];
	const server = createServer(async (req, res) => {
		let body = '';
		for await (const chunk of req) body += chunk;
		got.push(body);
		answer(res);
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	cleanup(() => {
		server.closeAllConnections();
		server.close();
	});
	return { got, url: `http://127.0.0.1:${server.address().port}` };
}

const PAIRED = { satellite_id: 'sat-1', secret: 'very-secret', api_base: 'http://api.test', hub_url: null, name: 'Kitchen display' };

describe('the identity file', () => {
	it('is readable by the owner only and leaves no temporary file', async () => {
		const dir = await tempDir();
		await saveIdentity(dir, PAIRED);
		await saveIdentity(dir, { ...PAIRED, name: 'New' });
		assert.equal((await stat(join(dir, 'identity.json'))).mode & 0o777, 0o600);
		assert.deepEqual(await readdir(dir), ['identity.json']);
		assert.equal((await loadIdentity(dir)).name, 'New');
	});

	it('keeps the old identity when the new one cannot be written', async () => {
		const dir = await tempDir();
		await saveIdentity(dir, PAIRED);
		const circular = { ...PAIRED };
		circular.self = circular;
		await assert.rejects(saveIdentity(dir, circular));
		assert.equal((await loadIdentity(dir)).secret, 'very-secret');
	});

	it('is flushed to disk before it replaces the old one', async (t) => {
		const flushed = [];
		const { writeFile: write } = fsPromises;
		t.mock.method(fsPromises, 'writeFile', (file, data, options) => {
			flushed.push(options.flush);
			return write(file, data, options);
		});
		syncBuiltinESMExports();
		await saveIdentity(await tempDir(), PAIRED);
		t.mock.restoreAll();
		syncBuiltinESMExports();
		assert.deepEqual(flushed, [true]);
	});

	it('is not quoted in the error when it is damaged', async () => {
		const dir = await tempDir();
		await writeFile(join(dir, 'identity.json'), '{"secret": very-secret}');
		await assert.rejects(loadIdentity(dir), (err) => /not valid JSON/.test(err.message) && !err.message.includes('very'));
	});
});

describe('starting up', () => {
	it('works with --local and no server, end to end', async () => {
		const stateDir = await tempDir();
		const { service } = await startService({ stateDir, local: true });
		assert.equal(service.health().ok, true);
		const viewer = await openSocket(`ws://127.0.0.1:${service.viewerPort}/viewer?token=${service.viewerToken()}`);
		assert.equal((await viewer.next('hello')).satellite.name, 'Kitchen display');
		const ha = await fakeHomeAssistant(service.wyomingPort);
		ha.send({ type: EVENT.RUN_SATELLITE });
		await ha.settled();
		viewer.say({ t: 'mic-start', mode: 'command' });
		await ha.next(EVENT.RUN_PIPELINE);

		// The second start uses the same identity and still asks nobody.
		const again = await startService({ stateDir, local: true });
		assert.equal(again.service.identity.satellite_id, service.identity.satellite_id);
	});

	it('stays up without an identity and says what is missing', async () => {
		const { service } = await startService({ stateDir: await tempDir() });
		const health = await fetch(`http://127.0.0.1:${service.viewerPort}/healthz`).then((r) => r.json());
		assert.equal(health.ok, false);
		assert.match(health.pairing_error, /--local/);
	});

	it('redeems a pairing code and stores what comes back', async () => {
		const stateDir = await tempDir();
		const calls = [];
		const { service } = await startService({
			stateDir,
			pairingCode: 'RH23-KSW5',
			apiBase: 'http://api.test/',
			fetchImpl: async (url, init) => {
				calls.push([url, JSON.parse(init.body)]);
				return Response.json({ satellite_id: 'sat-1', secret: 's', agent: { name: 'Ada' } });
			},
		});
		assert.equal(service.health().paired, true);
		assert.deepEqual(calls, [['http://api.test/api/home/satellite', { action: 'claim', code: 'RH23-KSW5', name: 'Kitchen display', version: '1.0.0', area: null }]]);
		assert.equal((await loadIdentity(stateDir)).agent.name, 'Ada');
	});

	it('does not spend the pairing code when the identity could not be stored', { skip: process.getuid?.() === 0 && 'root can write anywhere' }, async () => {
		const stateDir = await tempDir();
		await chmod(stateDir, 0o500);
		const { service } = await startService({ stateDir, pairingCode: 'RH23-KSW5' });
		assert.match(service.health().pairing_error, /EACCES/);
		await chmod(stateDir, 0o700);
	});

	it('does not wait forever for a server that never answers', async (t) => {
		t.mock.method(AbortSignal, 'timeout', (ms) => {
			assert.equal(ms, 10_000);
			return AbortSignal.abort(new Error('timed out'));
		});
		const hangs = (url, { signal } = {}) => new Promise((_, reject) => {
			if (signal?.aborted) reject(signal.reason);
			else signal?.addEventListener('abort', () => reject(signal.reason));
		});
		await assert.rejects(claimPairingCode({ apiBase: 'http://api.test', code: 'x', name: 'n', version: '1', fetchImpl: hangs }), /timed out/);

		const stateDir = await tempDir();
		await saveIdentity(stateDir, PAIRED);
		const { service, logged } = await startService({ stateDir, fetchImpl: hangs });
		assert.equal(service.health().paired, true);
		assert.ok(logged.some((e) => e.event === 'session.refresh_failed'));
	});

	it('contacts no server with --local, even when it was paired before', async () => {
		const { tokens, identity } = await dialledHub();
		const stateDir = await tempDir();
		await saveIdentity(stateDir, identity);
		const calls = [];
		const fetchImpl = async (url) => {
			calls.push(url);
			return Response.json({});
		};
		const { service } = await startService({ stateDir, local: true, fetchImpl });
		await sleep(200);
		assert.equal(service.health().hub_connected, false);
		assert.deepEqual([calls, tokens], [[], []]);
		await service.close();

		// Without it, the same identity uses both.
		const normal = await startService({ stateDir, fetchImpl });
		await until(() => normal.service.health().hub_connected);
		assert.equal(calls.length, 1);
		assert.deepEqual(tokens, ['hub-token']);
	});

	it('picks up a renamed agent at start', async () => {
		const stateDir = await tempDir();
		await saveIdentity(stateDir, { ...PAIRED, agent: { name: 'Old' } });
		const { service } = await startService({ stateDir, fetchImpl: async () => Response.json({ agent: { name: 'New' } }) });
		assert.equal(service.health().agent.name, 'New');
		assert.equal((await loadIdentity(stateDir)).agent.name, 'New');
	});

	it('dials no hub when that is switched off', async () => {
		const { tokens, identity } = await dialledHub();
		const stateDir = await tempDir();
		await saveIdentity(stateDir, identity);
		await startService({ stateDir, hub: false, fetchImpl: async () => Response.json({}) });
		await sleep(200);
		assert.deepEqual(tokens, []);
	});

	it('waits for the viewer to finish playing', async () => {
		const { service } = await startService({ stateDir: await tempDir(), local: true });
		const viewer = await openSocket(`ws://127.0.0.1:${service.viewerPort}/viewer?token=${service.viewerToken()}`);
		await viewer.next('hello');
		const ha = await fakeHomeAssistant(service.wyomingPort);
		ha.send({ type: EVENT.RUN_SATELLITE });
		ha.send(audioStartEvent({ rate: 22050, width: 2, channels: 1 }));
		ha.send(audioStopEvent(0));
		await viewer.next('audio-stop');
		await ha.settled();
		assert.ok(!ha.events.some((e) => e.type === EVENT.PLAYED));
		viewer.say({ t: 'played' });
		await ha.next(EVENT.PLAYED, 1000);
	});

	it('starts, now and next time, when the server sends the wrong kind of values', async () => {
		const stateDir = await tempDir();
		const wrong = { hub_url: 5, hub_token: {}, hub_token_exp: 'soon', name: ['x'] };
		const fetchImpl = async () => Response.json({ satellite_id: 'sat-1', secret: 's', ...wrong });
		const { service } = await startService({ stateDir, pairingCode: 'RH23-KSW5', fetchImpl });
		assert.equal(service.health().name, 'Kitchen display');
		assert.equal((await loadIdentity(stateDir)).hub_url, null);
		assert.equal((await startService({ stateDir, fetchImpl })).service.health().paired, true);

		// An identity that is no text would stop the first viewer or the first token.
		for (const bad of [{ satellite_id: 5, secret: 's' }, { satellite_id: 'x', secret: 5 }]) {
			await assert.rejects(claimPairingCode({ apiBase: 'http://api.test', code: 'x', name: 'n', version: '1', fetchImpl: async () => Response.json(bad) }), /did not return/);
		}
		assert.deepEqual(await refreshHubToken({ identity: { ...PAIRED, hub_url: 'ws://h', hub_token: 'old' }, fetchImpl: async () => Response.json(wrong) }),
			{ hub_url: 'ws://h', hub_token: 'old', hub_token_exp: 'soon', agent: undefined });
	});

	it('starts with a stored hub address that is not text', async () => {
		const stateDir = await tempDir();
		await saveIdentity(stateDir, { ...PAIRED, api_base: null, hub_url: 5 });
		const { logged } = await startService({ stateDir });
		assert.ok(logged.some((e) => e.event === 'hub.bad_url'));
	});

	it('does not send its secret after a redirect, or read a reply of any length', async () => {
		const elsewhere = await httpServer((res) => res.end('{"hub_token":"t"}'));
		const moved = await httpServer((res) => res.writeHead(307, { location: elsewhere.url }).end());
		await assert.rejects(refreshHubToken({ identity: { ...PAIRED, api_base: moved.url } }), /redirects to another address/);
		assert.equal(moved.got.length, 1);
		assert.deepEqual(elsewhere.got, []);
		const long = await httpServer((res) => res.end(JSON.stringify({ hub_token: 'x'.repeat(1_000_000) })));
		await assert.rejects(refreshHubToken({ identity: { ...PAIRED, api_base: long.url } }), /too long/);
	});

	it('starts with a hub address that is not an address', async () => {
		const stateDir = await tempDir();
		await saveIdentity(stateDir, { ...PAIRED, api_base: null, hub_url: 'nonsense', hub_token: 'hub-token' });
		const { service, logged } = await startService({ stateDir });
		assert.equal(service.health().hub_connected, false);
		assert.ok(!JSON.stringify(logged).includes('hub-token'));
	});

	it('plans the next token refresh within what a timer can hold', () => {
		assert.equal(refreshDelaySeconds(1000 + 1800, 1000), 1200);
		assert.equal(refreshDelaySeconds(0, 1000), 60);
		assert.equal(refreshDelaySeconds('soon', 1000), 60);
		assert.equal(refreshDelaySeconds(1000 + 60 * 86_400, 1000), 86_400);
	});
});

describe('the command line', () => {
	it('prints a token and nothing else, wherever the command stands', async () => {
		const dir = await tempDir();
		await saveIdentity(dir, PAIRED);
		for (const args of [['token', '--state-dir', dir], ['--state-dir', dir, 'token']]) {
			const { code, out } = await run(['src/index.js', ...args]);
			assert.equal(code, 0);
			const check = verifyToken(out.trimEnd(), PAIRED.secret);
			assert.equal(check.claims.sid, 'sat-1');
			assert.equal(check.claims.role, ROLE.VIEWER);
		}
	});

	it('refuses what it does not understand', async () => {
		const dir = await tempDir();
		const cases = [[['token', '--state-dir', dir], 1], [['tokne'], 2], [['--nmae', 'x'], 2], [['--viewer-port', 'abc'], 2], [['hub'], 2]];
		const codes = await Promise.all(cases.map(([args]) => run(['src/index.js', ...args]).then((r) => r.code)));
		assert.deepEqual(codes, cases.map(([, code]) => code));
	});

	it('listens where it is told to', async () => {
		const cases = await Promise.all([
			start(['--local', '--host', '127.0.0.1', '--state-dir', await tempDir()]),
			start(['--local', '--state-dir', await tempDir()], { BIND_HOST: '127.0.0.1' }),
		]);
		for (const logged of cases) {
			assert.equal(logged('wyoming.listening').host, '127.0.0.1');
			assert.equal(logged('viewer.listening').host, '127.0.0.1');
		}
	});

	it('makes a local identity when the environment says so, as the Docker command does', async () => {
		const logged = await start(['--host', '127.0.0.1', '--state-dir', await tempDir()], { SATELLITE_LOCAL: 'on' });
		assert.equal(logged('satellite.ready').paired, true);
	});

	it('dials the hub, unless a flag or the environment says no', async () => {
		const { tokens, identity } = await dialledHub();
		const dir = await tempDir();
		await saveIdentity(dir, { ...identity, api_base: null });
		const args = ['--host', '127.0.0.1', '--state-dir', dir];
		await Promise.all([start([...args, '--no-hub']), start(args, { SATELLITE_HUB: 'off' }), start([...args, '--local'])]);
		await sleep(300);
		assert.deepEqual(tokens, []);
		await start(args);
		await until(() => tokens.length === 1);
	});

	it('exits on SIGTERM', async () => {
		const dir = await tempDir();
		const child = spawn(process.execPath, ['src/index.js', '--local', '--host', '127.0.0.1', '--wyoming-port', '0', '--viewer-port', '0', '--state-dir', dir], { cwd: ROOT, env: {} });
		cleanup(() => child.kill('SIGKILL'));
		let out = '';
		const exited = new Promise((resolve) => child.on('close', resolve));
		child.stdout.on('data', (b) => {
			out += b;
			if (out.includes('satellite.ready')) child.kill('SIGTERM');
		});
		assert.equal(await exited, 0);
		assert.ok(!out.includes(JSON.parse(await readFile(join(dir, 'identity.json'), 'utf8')).secret));
	});
});

describe('the provisioning script', () => {
	/** The parts of the Home Assistant API the script uses, in a home that already has a voice device. */
	async function fakeHome({ hangUpOn } = {}) {
		const calls = [];
		const registry = [{ entity_id: 'select.bedroom_assistant', unique_id: 'old-pipeline', config_entry_id: 'old' }];
		let entries = 0;
		const kinds = [['stt.a'], ['tts.a'], ['wake_word.a'], ['assist_satellite.a', 'select.a_assistant']];
		const http = createServer(async (req, res) => {
			let body = '';
			for await (const chunk of req) body += chunk;
			calls.push(`${req.method} ${req.url}`);
			let reply = {};
			if (req.url.endsWith('/entry')) reply = [{ entry_id: 'old', domain: 'wyoming', title: 'Bedroom' }, { entry_id: 'hue', domain: 'hue', title: 'Hue' }];
			else if (req.url.endsWith('/flow')) reply = { flow_id: 'f' };
			else if (req.url.endsWith('/flow/f')) {
				const id = `new-${entries}`;
				for (const entity_id of kinds[entries]) registry.push({ entity_id, unique_id: `${id}-pipeline`, config_entry_id: id });
				entries += 1;
				reply = { type: 'create_entry', title: JSON.parse(body).host, result: { entry_id: id } };
			}
			res.end(JSON.stringify(reply));
		});
		new WebSocketServer({ server: http }).on('connection', (ws) => {
			ws.send('{"type":"auth_required"}');
			ws.on('message', (raw) => {
				const { id, type, ...rest } = JSON.parse(raw);
				if (type === hangUpOn) return ws.close();
				if (type === 'auth') return ws.send('{"type":"auth_ok"}');
				calls.push(type === 'call_service' ? `select ${rest.service_data.entity_id}` : type);
				const result = { 'config/entity_registry/list': registry, 'assist_pipeline/pipeline/list': { pipelines: [] }, 'assist_pipeline/pipeline/create': { id: 'p' } }[type] ?? null;
				return ws.send(JSON.stringify({ id, success: true, result }));
			});
		});
		await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
		cleanup(() => http.close());
		const provision = (...flags) => run(['scripts/provision-ha-pipeline.mjs', '--url', `http://127.0.0.1:${http.address().port}`, ...flags], { HOME_ASSISTANT_TOKEN: 't' });
		return { calls, provision };
	}

	it('leaves the rest of the home alone by default', async () => {
		const { calls, provision } = await fakeHome();
		const { code, err } = await provision();
		assert.equal(code, 0, err);
		assert.deepEqual(calls.filter((c) => c.startsWith('DELETE')), []);
		assert.deepEqual(calls.filter((c) => c.startsWith('select ')), ['select select.a_assistant']);
		assert.ok(!calls.includes('assist_pipeline/pipeline/set_preferred'));
	});

	it('deletes Wyoming entries and changes the default pipeline only when asked', async () => {
		const { calls, provision } = await fakeHome();
		const { code, err } = await provision('--replace-existing', '--set-preferred');
		assert.equal(code, 0, err);
		assert.deepEqual(calls.filter((c) => c.startsWith('DELETE')), ['DELETE /api/config/config_entries/entry/old']);
		assert.ok(calls.includes('assist_pipeline/pipeline/set_preferred'));
	});

	it('fails when Home Assistant hangs up, during the login or later', async () => {
		for (const hangUpOn of ['auth', 'config/entity_registry/list', 'assist_pipeline/pipeline/list']) {
			const { provision } = await fakeHome({ hangUpOn });
			const { code, err } = await provision();
			assert.equal(code, 1, hangUpOn);
			assert.match(err, /failed: Home Assistant closed the connection/);
		}
	});
});

describe('the pipeline check', () => {
	it('fails when the speech service hangs up', async () => {
		const piper = createTcpServer((socket) => {
			socket.on('error', () => {});
			socket.once('data', () => socket.end());
		});
		await new Promise((resolve) => piper.listen(0, '127.0.0.1', resolve));
		cleanup(() => piper.close());
		const { code, err } = await run(['scripts/pipeline-run.mjs', '--token', 'x', '--piper', `127.0.0.1:${piper.address().port}`]);
		assert.equal(code, 1);
		assert.match(err, /failed: piper hung up/);
	});
});
