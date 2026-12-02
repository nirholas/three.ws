// Run Google's three-live-cli on untrusted scene scripts.
//
// Every scene script that reaches this worker was written by a model or a
// stranger, so the CLI never runs with the worker's privileges:
//
//   - its own network, PID, IPC and UTS namespaces, as uid 65534 with no
//     capabilities and no-new-privs (exec-core.js isolate(), the same code the
//     sandbox runner uses). The two AI tools keep the network so the CLI can
//     reach the three.ws AI proxy; everything else sees only loopback.
//   - kernel rlimits on CPU seconds, file size and address space, plus a wall
//     clock that kills the whole process group.
//   - a clean environment. The only secret a child ever sees is the AI proxy
//     token, and only for the two AI tools: it is scoped to that proxy, which
//     rate limits it and can do nothing but chat and image generation.
//   - a private job directory. Every path argument a caller could use to read
//     or write the filesystem (inputPath, outputPath, texturePackPath) is
//     dropped, and so is every argument that would point the CLI at another
//     host (aiEndpoint, aiImageEndpoint, base).
//
// The script itself also runs inside the CLI's own Boa sandbox (no fetch, no
// eval, loop and recursion budgets, scene quotas). The layers above are there
// for the day that sandbox has a bug.

import { spawn } from 'node:child_process';
import { chown, mkdtemp, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { isolate, withLimits, SANDBOX_UID } from '../../api/_lib/sandbox/exec-core.js';
import { compactPng, cropPngTop } from './png.js';

export const TOOL_NAMES = Object.freeze([
	'three_live_validate',
	'three_live_render',
	'three_live_convert',
	'three_live_sim',
	'three_live_link',
	'three_live_gym_reset',
	'three_live_gym_step',
	'three_live_gym_close',
	'three_live_from_image',
	'three_live_bake_textures',
]);

/** Tools that call the AI proxy, so their child keeps a network interface. */
export const NETWORK_TOOLS = new Set(['three_live_from_image', 'three_live_bake_textures']);

/** Arguments no caller may set: filesystem paths and foreign hosts. */
const FORBIDDEN_ARGS = ['inputPath', 'outputPath', 'texturePackPath', 'aiEndpoint', 'aiImageEndpoint', 'base'];

export const MAX_SCRIPT_BYTES = 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_DIM = 2048;
// three-live-cli stamps its viewport label in a fixed 44x13 px box at (8, 8)
// on every single-view render, whatever the output size.
const HERO_LABEL_ROWS = 24;
const DATA_IMAGE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/;

export class WorkerInputError extends Error {
	constructor(message, status = 400) {
		super(message);
		this.status = status;
	}
}

function clampInt(v, lo, hi) {
	const n = Math.round(Number(v));
	if (!Number.isFinite(n)) return undefined;
	return Math.min(hi, Math.max(lo, n));
}

export function checkCode(code, { required = true } = {}) {
	if (code === undefined || code === null || code === '') {
		if (required) throw new WorkerInputError('code is required: a three-live scene script');
		return undefined;
	}
	if (typeof code !== 'string') throw new WorkerInputError('code must be a string');
	if (Buffer.byteLength(code) > MAX_SCRIPT_BYTES) throw new WorkerInputError('code is larger than the 1 MiB script limit', 413);
	return code;
}

function checkImage(value, field) {
	const compact = typeof value === 'string' ? value.replace(/\s/g, '') : '';
	if (!DATA_IMAGE.test(compact)) throw new WorkerInputError(`${field} must be a data:image/png|jpeg|webp;base64 URI`);
	const b64 = compact.slice(compact.indexOf(',') + 1);
	if ((b64.length * 3) / 4 > MAX_IMAGE_BYTES) throw new WorkerInputError(`${field} is larger than 12 MB`, 413);
	return compact;
}

/**
 * Copy of `args` that is safe to hand the CLI: unknown tools refused, path and
 * host arguments removed, sizes clamped, images limited to inline data URIs.
 * @param {string} name
 * @param {Record<string, unknown>} args
 */
export function sanitizeArgs(name, args) {
	if (!TOOL_NAMES.includes(name)) throw new WorkerInputError(`unknown tool: ${name}`, 404);
	const out = { ...(args && typeof args === 'object' && !Array.isArray(args) ? args : {}) };
	for (const k of FORBIDDEN_ARGS) delete out[k];
	const needsCode = !['three_live_gym_step', 'three_live_gym_close', 'three_live_from_image'].includes(name);
	if (needsCode) out.code = checkCode(out.code);
	else if ('code' in out) out.code = checkCode(out.code, { required: false });
	for (const k of ['width', 'height']) if (k in out) out[k] = clampInt(out[k], 16, MAX_DIM);
	if ('frames' in out) out.frames = clampInt(out.frames, 1, 16);
	if ('duration' in out) out.duration = Math.min(60, Math.max(0, Number(out.duration) || 0));
	if ('ticks' in out) out.ticks = clampInt(out.ticks, 1, 600);
	if ('maxRepairs' in out) out.maxRepairs = clampInt(out.maxRepairs, 0, 4);
	if ('visualTurns' in out) out.visualTurns = clampInt(out.visualTurns, 0, 3);
	if ('reference' in out && out.reference !== undefined) out.reference = checkImage(out.reference, 'reference');
	if (name === 'three_live_from_image') out.image = checkImage(out.image, 'image');
	return out;
}

/** argv that keeps the network but isolates PID/IPC/UTS and drops privileges. */
export function isolateKeepNetwork(argv, mode) {
	const ns = ['--pid', '--ipc', '--uts', '--fork', '--kill-child', '--mount-proc'];
	if (mode === 'root') {
		return ['unshare', ...ns, '--', 'setpriv', `--reuid=${SANDBOX_UID}`, `--regid=${SANDBOX_UID}`, '--clear-groups', '--no-new-privs', '--inh-caps=-all', '--bounding-set=-all', '--', ...argv];
	}
	if (mode === 'userns') {
		return ['unshare', '--user', `--map-user=${SANDBOX_UID}`, `--map-group=${SANDBOX_UID}`, ...ns, '--', 'setpriv', '--no-new-privs', '--', ...argv];
	}
	throw new Error(`unknown isolation mode: ${mode}`);
}

/**
 * The runner: one instance per worker process.
 * @param {object} o
 * @param {string} o.bin            path to three-live-cli
 * @param {string|null} o.isolation 'root' | 'userns' | null (null refuses every job)
 * @param {object} [o.ai]           { endpoint, imageEndpoint, model, imageModel, key }
 * @param {string} [o.playBase]     page three_live_link points at
 * @param {string} [o.jobsDir]
 */
export function createRunner({ bin, isolation, ai = {}, playBase, jobsDir = tmpdir(), wallSeconds = 90, aiWallSeconds = 280, memoryMb = 1536 }) {
	async function makeJobDir() {
		const dir = await mkdtemp(path.join(jobsDir, 'tl-'));
		await chmod(dir, 0o700);
		if (isolation === 'root') await chown(dir, SANDBOX_UID, SANDBOX_UID);
		return dir;
	}

	function childEnv(dir, network) {
		const env = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: dir, TMPDIR: dir, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', RUST_MIN_STACK: '8388608' };
		if (network) {
			if (ai.endpoint) env.THREE_LIVE_AI_ENDPOINT = ai.endpoint;
			if (ai.model) env.THREE_LIVE_AI_MODEL = ai.model;
			if (ai.imageEndpoint) env.THREE_LIVE_AI_IMAGE_ENDPOINT = ai.imageEndpoint;
			if (ai.imageModel) env.THREE_LIVE_AI_IMAGE_MODEL = ai.imageModel;
			if (ai.key) env.THREE_LIVE_AI_KEY = ai.key;
		}
		return env;
	}

	function argvFor(cliArgs, network, seconds) {
		if (!isolation) throw new WorkerInputError('this worker has no usable process isolation and refuses to run scene scripts', 503);
		const limits = { wallSeconds: seconds, cpu: 2, memoryMb, fileBytes: 256 * 1024 * 1024 };
		const inner = withLimits([bin, ...cliArgs], { limits, language: 'native' });
		return network ? isolateKeepNetwork(inner, isolation) : isolate(inner, isolation);
	}

	/**
	 * Spawn the CLI, feed `stdin`, collect stdout. Kills the process group on
	 * the wall clock or when output passes `maxOutput`.
	 */
	function spawnCli({ cliArgs, dir, network, seconds, stdin = null, onLine = null, maxOutput = 96 * 1024 * 1024 }) {
		const argv = argvFor(cliArgs, network, seconds);
		return new Promise((resolve) => {
			const child = spawn(argv[0], argv.slice(1), { cwd: dir, env: childEnv(dir, network), detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
			const out = [];
			let outBytes = 0;
			let err = '';
			let pending = '';
			let timedOut = false;
			let flooded = false;
			const kill = () => {
				try {
					process.kill(-child.pid, 'SIGKILL');
				} catch {
					try {
						child.kill('SIGKILL');
					} catch {
						/* already gone */
					}
				}
			};
			const timer = setTimeout(() => {
				timedOut = true;
				kill();
			}, seconds * 1000);
			child.stdout.on('data', (c) => {
				outBytes += c.length;
				if (outBytes > maxOutput) {
					flooded = true;
					kill();
					return;
				}
				if (onLine) {
					pending += c.toString('utf8');
					let i;
					while ((i = pending.indexOf('\n')) >= 0) {
						const line = pending.slice(0, i);
						pending = pending.slice(i + 1);
						if (line.trim()) onLine(line, child);
					}
				} else out.push(c);
			});
			child.stderr.on('data', (c) => {
				if (err.length < 16384) err += c.toString('utf8');
			});
			child.on('error', (e) => {
				clearTimeout(timer);
				resolve({ code: null, stdout: '', stderr: String(e.message), timedOut, flooded });
			});
			child.on('close', (code, signal) => {
				clearTimeout(timer);
				if (onLine && pending.trim()) onLine(pending, child);
				resolve({ code, signal, stdout: Buffer.concat(out).toString('utf8'), stderr: err, timedOut, flooded });
			});
			child.stdin.on('error', () => {});
			if (stdin !== null) child.stdin.write(stdin);
			if (!onLine) child.stdin.end();
		});
	}

	/**
	 * One `three-live-cli mcp` session: initialize, run `calls` in order, close.
	 * @param {{ name: string, arguments: object }[]} calls  already sanitized
	 * @returns {Promise<object[]>} the MCP `result` (or `{ error }`) per call
	 */
	async function mcpSession(calls, { dir, network = false, seconds = wallSeconds } = {}) {
		const results = new Array(calls.length);
		let remaining = calls.length;
		const lines = [
			{ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'three-ws-scene-forge', version: '1' } } },
			{ jsonrpc: '2.0', method: 'notifications/initialized' },
			...calls.map((c, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: c.name, arguments: c.arguments } })),
		];
		const run = await spawnCli({
			cliArgs: ['mcp'],
			dir,
			network,
			seconds,
			stdin: lines.map((l) => JSON.stringify(l)).join('\n') + '\n',
			onLine(line, child) {
				let msg;
				try {
					msg = JSON.parse(line);
				} catch {
					return;
				}
				if (!Number.isInteger(msg.id) || msg.id < 1 || msg.id > calls.length) return;
				results[msg.id - 1] = msg.error ? { error: msg.error.message || 'tool call failed' } : msg.result;
				if (--remaining === 0) child.stdin.end();
			},
		});
		for (let i = 0; i < results.length; i++) {
			if (results[i]) continue;
			const why = run.timedOut ? `timed out after ${seconds}s` : run.flooded ? 'produced too much output' : `exited (${run.code ?? run.signal}) ${run.stderr.trim().slice(0, 400)}`;
			results[i] = { error: `three-live-cli ${why}` };
		}
		return results;
	}

	/** Parse an MCP result: { json, images: [{ mime, base64 }], isError, text } */
	function parseResult(result) {
		if (!result || result.error) return { error: result?.error || 'no result', isError: true, images: [], json: null, text: '' };
		const images = [];
		let text = '';
		for (const c of result.content || []) {
			if (c.type === 'image' && c.data) {
				const buf = c.mimeType === 'image/png' ? compactPng(Buffer.from(c.data, 'base64')) : Buffer.from(c.data, 'base64');
				images.push({ mime: c.mimeType || 'image/png', base64: buf.toString('base64'), bytes: buf.length });
			} else if (c.type === 'text' && typeof c.text === 'string') text += (text ? '\n' : '') + c.text;
		}
		let json = null;
		try {
			json = JSON.parse(text);
		} catch {
			json = null;
		}
		return { json, text, images, isError: Boolean(result.isError) };
	}

	async function readFileB64(file) {
		try {
			const buf = await readFile(file);
			return { base64: buf.toString('base64'), bytes: buf.length };
		} catch {
			return null;
		}
	}

	/**
	 * The hero frame is the gallery thumbnail and the share image, so it is a
	 * beauty render: grid and annotations off (the MCP render tool defaults both
	 * on), rendered HERO_LABEL_ROWS taller and cropped back to size so the CLI's
	 * "CAMERA" viewport label is gone.
	 */
	function cleanHero(image) {
		if (!image) return null;
		const buf = cropPngTop(Buffer.from(image.base64, 'base64'), HERO_LABEL_ROWS);
		return { ...image, base64: buf.toString('base64'), bytes: buf.length };
	}

	/**
	 * The full build Scene Forge needs for one script: diagnostics, a quad
	 * contact sheet, a hero frame, GLB, USDZ and a share link, in one session.
	 */
	async function build({ code, width = 1024, height = 1024, heroWidth = 1200, heroHeight = 630, texturePack } = {}) {
		code = checkCode(code);
		const dir = await makeJobDir();
		const started = Date.now();
		try {
			const tp = texturePack && typeof texturePack === 'object' ? { texturePack } : {};
			const validate = parseResult((await mcpSession([{ name: 'three_live_validate', arguments: { code, ...tp } }], { dir }))[0]);
			const report = validate.json;
			if (!report || report.valid === false || validate.isError) {
				return { ok: false, stage: 'validate', valid: false, validation: report, error: validate.error || (report ? null : validate.text.slice(0, 2000)), ms: Date.now() - started };
			}
			const glbPath = path.join(dir, 'scene.glb');
			const usdzPath = path.join(dir, 'scene.usdz');
			const calls = [
				{ name: 'three_live_render', arguments: { code, view: 'quad', grid: true, annotations: true, width: clampInt(width, 256, MAX_DIM), height: clampInt(height, 256, MAX_DIM), ...tp } },
				{ name: 'three_live_render', arguments: { code, view: 'camera', grid: false, annotations: false, width: clampInt(heroWidth, 256, MAX_DIM), height: clampInt(heroHeight, 256, MAX_DIM - HERO_LABEL_ROWS) + HERO_LABEL_ROWS, ...tp } },
				{ name: 'three_live_convert', arguments: { code, format: 'glb', outputPath: glbPath, ...tp } },
				{ name: 'three_live_convert', arguments: { code, format: 'usdz', outputPath: usdzPath, ...tp } },
				...(playBase ? [{ name: 'three_live_link', arguments: { code, base: playBase } }] : []),
			];
			const [sheetR, heroR, glbR, usdzR, linkR] = (await mcpSession(calls, { dir })).map(parseResult);
			const glb = glbR.isError ? null : await readFileB64(glbPath);
			const usdz = usdzR.isError ? null : await readFileB64(usdzPath);
			return {
				ok: Boolean(glb),
				stage: glb ? 'done' : 'convert',
				valid: true,
				validation: report,
				render: sheetR.json,
				sheet: sheetR.images[0] || null,
				hero: cleanHero(heroR.images[0]),
				glb,
				usdz,
				glbReport: glbR.json,
				link: linkR?.json || null,
				error: glb ? null : glbR.error || glbR.text.slice(0, 2000) || 'GLB export failed',
				ms: Date.now() - started,
			};
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}

	/** Run one MCP tool. convert and bake_textures return their files inline. */
	async function tool(name, rawArgs) {
		if (name.startsWith('three_live_gym_')) throw new WorkerInputError('gym tools run through /gym/reset and /gym/step, which keep the episode in a session the caller holds');
		const args = sanitizeArgs(name, rawArgs);
		const network = NETWORK_TOOLS.has(name);
		if (network && !ai.endpoint && name === 'three_live_from_image') throw new WorkerInputError('from_image needs THREE_LIVE_AI_ENDPOINT on the worker', 503);
		if (network && !ai.imageEndpoint && name === 'three_live_bake_textures') throw new WorkerInputError('bake_textures needs THREE_LIVE_AI_IMAGE_ENDPOINT on the worker', 503);
		const dir = await makeJobDir();
		try {
			let outFile = null;
			if (name === 'three_live_convert') {
				const fmt = args.format === 'usdz' ? 'usdz' : 'glb';
				args.format = fmt;
				outFile = path.join(dir, `scene.${fmt}`);
				args.outputPath = outFile;
			} else if (name === 'three_live_bake_textures') {
				outFile = path.join(dir, 'scene.textures.json');
				args.outputPath = outFile;
			} else if (name === 'three_live_link' && playBase) {
				args.base = playBase;
			}
			const [res] = await mcpSession([{ name, arguments: args }], { dir, network, seconds: network ? aiWallSeconds : wallSeconds });
			const parsed = parseResult(res);
			const files = [];
			if (outFile) {
				const f = await readFileB64(outFile);
				if (f) {
					const mime = outFile.endsWith('.glb') ? 'model/gltf-binary' : outFile.endsWith('.usdz') ? 'model/vnd.usdz+zip' : 'application/json';
					files.push({ name: path.basename(outFile), mime, ...f });
				}
			}
			if (parsed.json && typeof parsed.json === 'object' && 'outputPath' in parsed.json) parsed.json.outputPath = null;
			return { name, isError: parsed.isError, error: parsed.error || null, json: parsed.json, text: parsed.json ? null : parsed.text, images: parsed.images, files };
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}

	function gymFlags({ watch, includeFrame, view, width, height }, dir) {
		const flags = [];
		if (Array.isArray(watch) && watch.length) {
			const names = watch.map(String).filter((w) => /^[\w .:-]{1,80}$/.test(w)).slice(0, 64);
			if (names.length) flags.push('--watch', names.join(','));
		}
		let framePath = null;
		if (includeFrame) {
			framePath = path.join(dir, 'frame.png');
			flags.push('--frame', framePath);
			if (['camera', 'front', 'top', 'right', 'iso', 'quad'].includes(view)) flags.push('--view', view);
			const w = clampInt(width, 64, 1024);
			const h = clampInt(height, 64, 1024);
			if (w) flags.push('--width', String(w));
			if (h) flags.push('--height', String(h));
		}
		return { flags, framePath };
	}

	async function gymRun(cliArgs, dir, sessionPath, framePath) {
		const run = await spawnCli({ cliArgs, dir, network: false, seconds: wallSeconds });
		if (run.code !== 0) {
			const msg = run.timedOut ? `timed out after ${wallSeconds}s` : (run.stdout.trim() || run.stderr.trim()).slice(0, 2000) || `exit ${run.code}`;
			throw new WorkerInputError(`gym: ${msg}`, 422);
		}
		let observation;
		try {
			observation = JSON.parse(run.stdout);
		} catch {
			throw new WorkerInputError(`gym printed something that is not an observation: ${run.stdout.slice(0, 400)}`, 502);
		}
		const session = JSON.parse(await readFile(sessionPath, 'utf8'));
		let frame = null;
		if (framePath) {
			const f = await readFileB64(framePath);
			if (f) {
				const buf = compactPng(Buffer.from(f.base64, 'base64'));
				frame = { mime: 'image/png', base64: buf.toString('base64'), bytes: buf.length };
			}
		}
		return { observation, session, frame };
	}

	/** Start an episode. The caller keeps the returned session for /gym/step. */
	async function gymReset(body = {}) {
		const code = checkCode(body.code);
		const dir = await makeJobDir();
		try {
			const input = path.join(dir, 'level.js');
			const sessionPath = path.join(dir, 'session.json');
			await writeFile(input, code);
			if (isolation === 'root') await chown(input, SANDBOX_UID, SANDBOX_UID);
			const { flags, framePath } = gymFlags(body, dir);
			return await gymRun(['gym', 'reset', input, '--session', sessionPath, ...flags], dir, sessionPath, framePath);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}

	/** Advance an episode the caller holds. */
	async function gymStep(body = {}) {
		const session = body.session;
		if (!session || typeof session !== 'object' || typeof session.source !== 'string') throw new WorkerInputError('session is required: the object /gym/reset or the last /gym/step returned');
		checkCode(session.source);
		const actions = Array.isArray(body.actions) ? body.actions : [];
		if (actions.length > 64) throw new WorkerInputError('at most 64 actions per step');
		const dir = await makeJobDir();
		try {
			const sessionPath = path.join(dir, 'session.json');
			await writeFile(sessionPath, JSON.stringify(session));
			if (isolation === 'root') await chown(sessionPath, SANDBOX_UID, SANDBOX_UID);
			const { flags, framePath } = gymFlags(body, dir);
			const ticks = clampInt(body.ticks ?? 30, 1, 600);
			return await gymRun(['gym', 'step', '--session', sessionPath, '--actions', JSON.stringify(actions), '--ticks', String(ticks), ...flags], dir, sessionPath, framePath);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}

	return { build, tool, gymReset, gymStep, mcpSession, parseResult };
}
