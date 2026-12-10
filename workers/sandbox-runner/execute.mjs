// One sandboxed execution, shared by the two ways the runner is driven:
//
//   server.mjs    the Cloud Run service (backend `cloudrun`): a job arrives over
//                 HTTP and events stream back as NDJSON on the response
//   exec-cli.mjs  inside an E2B microVM (backend `e2b`): the API uploads the job
//                 as a file and reads events from the command's stdout
//
// Both call execute() with the same job body, so a program behaves the same on
// either backend. Isolation, limits, process supervision and the changed-file
// diff are exec-core.js, the module the API's local and docker backends use.
//
// Trust model. The program runs in its own network, PID and IPC namespace as
// uid 65534 with no capabilities, no-new-privs, and kernel rlimits. It sees only
// its workspace, its temp directory and a unix socket. That socket is the
// bridge: each message is forwarded to the API with the per-execution bearer
// token, and the API decides (tool tier, host allowlist, fund-moving tools
// refused). The process that calls execute() holds no credential the program
// can reach: its own environment is never passed down (programEnv builds a
// clean one).

import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StringDecoder } from 'node:string_decoder';

import {
	SOURCE_FILE,
	changed,
	collectFiles,
	isolate,
	materialize,
	programEnv,
	programFor,
	runProcess,
	serveBridge,
	snapshot,
	terminalScript,
	withLimits,
} from '../../api/_lib/sandbox/exec-core.js';
import { normalizeWorkspacePath } from '../../api/_lib/sandbox/paths.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CLIENTS_DIR = path.join(HERE, '..', '..', 'api', '_lib', 'sandbox', 'clients');
const BRIDGE_TIMEOUT_MS = 60_000;
const GCS_API = 'https://storage.googleapis.com/storage/v1';

/** An error with the HTTP status and code the caller reports. */
export function runnerError(message, status, code) {
	return Object.assign(new Error(message), { status, code });
}

async function metadataToken() {
	const res = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
		headers: { 'Metadata-Flavor': 'Google' },
		signal: AbortSignal.timeout(5000),
	});
	if (!res.ok) throw runnerError(`metadata server answered ${res.status}`, 502, 'workspace_unavailable');
	return (await res.json()).access_token;
}

/** Pull a workspace prefix from GCS with the runner's own service account. */
async function pullGcs({ bucket, prefix }) {
	if (!/^[a-z0-9][a-z0-9._-]{2,221}$/.test(String(bucket)) || !/^runs\/[A-Za-z0-9_-]{6,80}\/$/.test(String(prefix))) {
		throw runnerError('bad workspace location', 400, 'bad_request');
	}
	const auth = { authorization: `Bearer ${await metadataToken()}` };
	const files = [];
	let pageToken = '';
	do {
		const q = new URLSearchParams({ prefix, fields: 'items(name),nextPageToken', maxResults: '1000' });
		if (pageToken) q.set('pageToken', pageToken);
		const res = await fetch(`${GCS_API}/b/${encodeURIComponent(bucket)}/o?${q}`, { headers: auth, signal: AbortSignal.timeout(30_000) });
		if (!res.ok) throw runnerError(`GCS list answered ${res.status}`, 502, 'workspace_unavailable');
		const body = await res.json();
		for (const item of body.items || []) {
			const rel = item.name.slice(prefix.length);
			if (!rel || rel.endsWith('/')) continue;
			const obj = await fetch(`${GCS_API}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(item.name)}?alt=media`, {
				headers: auth,
				signal: AbortSignal.timeout(60_000),
			});
			if (!obj.ok) throw runnerError(`GCS read answered ${obj.status}`, 502, 'workspace_unavailable');
			files.push({ path: rel, data: Buffer.from(await obj.arrayBuffer()) });
		}
		pageToken = body.nextPageToken || '';
	} while (pageToken);
	return files;
}

async function workspaceFiles(workspace) {
	if (workspace?.gcs) return pullGcs(workspace.gcs);
	return (workspace?.files || []).map((f) => ({ path: f.path, data: Buffer.from(String(f.data_base64 || ''), 'base64') }));
}

function sourceFor(job) {
	if (job?.kind === 'terminal') return { file: SOURCE_FILE.terminal, text: terminalScript(String(job.command ?? '')) };
	const file = SOURCE_FILE[job?.language];
	if (job?.kind !== 'code' || !file) throw runnerError(`unsupported job: ${job?.kind}/${job?.language}`, 400, 'bad_language');
	return { file, text: String(job.code ?? '') };
}

/** Forward one bridge message to the API and return the wire response. */
function forwardBridge(bridge) {
	return async (msg) => {
		try {
			const res = await fetch(bridge.url, {
				method: 'POST',
				headers: { 'content-type': 'application/json', authorization: `Bearer ${bridge.token}` },
				body: JSON.stringify(msg),
				signal: AbortSignal.timeout(BRIDGE_TIMEOUT_MS),
			});
			const body = await res.json().catch(() => null);
			if (body && typeof body === 'object' && typeof body.ok === 'boolean') return body;
			return { ok: false, error: { code: 'bridge_unavailable', message: `the platform answered ${res.status} to a bridge call` } };
		} catch (err) {
			return { ok: false, error: { code: 'bridge_unavailable', message: `the platform bridge did not answer: ${err.message}` } };
		}
	};
}

/** The program runs as uid 65534; give it the directories it writes and read access to the rest. */
async function openForNobody(root, dirs, programFile) {
	const walk = async (p) => {
		await fs.chmod(p, 0o777);
		for (const ent of await fs.readdir(p, { withFileTypes: true })) {
			const a = path.join(p, ent.name);
			if (ent.isDirectory()) await walk(a);
			else if (ent.isFile()) await fs.chmod(a, 0o666);
		}
	};
	for (const d of [dirs.workspace, dirs.tmp, dirs.sock]) await walk(d);
	await fs.chmod(root, 0o755);
	await fs.chmod(dirs.prog, 0o755);
	await fs.chmod(programFile, 0o644);
}

/**
 * Run one job and report it through emit: `started`, then `stdout` and
 * `stderr` while the program runs, then one `result`. Throws (with status and
 * code) when the job cannot start; the caller turns that into an `error`.
 *
 * @param {{ job: object, workspace?: object, limits: object, bridge: { url: string, token: string } }} body
 * @param {(ev: object) => void} emit
 * @param {AbortSignal} signal
 * @param {{ isolationMode: string, jobsDir: string, files?: { path: string, data: Buffer }[] }} o
 *   files, when given, is the workspace already on hand (the E2B CLI reads it
 *   from disk) and body.workspace is not consulted.
 */
export async function execute(body, emit, signal, { isolationMode, jobsDir, files: preloaded = null }) {
	const { job, workspace, limits, bridge } = body || {};
	if (!limits || typeof limits.wallSeconds !== 'number' || typeof limits.memoryMb !== 'number') {
		throw runnerError('limits are required', 400, 'bad_request');
	}
	if (!bridge?.url || !bridge?.token) throw runnerError('bridge is required', 400, 'bad_request');
	if (!isolationMode) throw runnerError('this host cannot isolate a program and refuses to run one', 503, 'no_isolation');
	const src = sourceFor(job);
	const files = preloaded || (await workspaceFiles(workspace));

	await fs.mkdir(jobsDir, { recursive: true });
	const root = await fs.mkdtemp(path.join(jobsDir, `job-${randomUUID().slice(0, 8)}-`));
	const dirs = {
		workspace: path.join(root, 'workspace'),
		prog: path.join(root, 'prog'),
		tmp: path.join(root, 'tmp'),
		sock: path.join(root, 'sock'),
	};
	let server = null;
	try {
		for (const d of [...Object.values(dirs), path.join(root, 'node_modules')]) await fs.mkdir(d, { recursive: true });
		for (const f of files) normalizeWorkspacePath(f.path);
		await materialize(dirs.workspace, files);
		const programFile = path.join(dirs.prog, src.file);
		await fs.writeFile(programFile, src.text);
		await fs.symlink(path.join(CLIENTS_DIR, 'node', 'three_ws'), path.join(root, 'node_modules', 'three_ws'));
		await openForNobody(root, dirs, programFile);

		const before = await snapshot(dirs.workspace);
		const socketPath = path.join(dirs.sock, 'bridge.sock');
		server = await serveBridge(socketPath, forwardBridge(bridge));

		const language = job.kind === 'terminal' ? 'bash' : job.language;
		const argv = isolate(withLimits(programFor(job, { programPath: programFile, memoryMb: limits.memoryMb }), { limits, language }), isolationMode);
		emit({ type: 'started', isolation: isolationMode });
		const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
		const r = await runProcess({
			argv,
			cwd: dirs.workspace,
			env: programEnv({ workspace: dirs.workspace, socketPath, clientsDir: CLIENTS_DIR, tmpDir: dirs.tmp, cpu: limits.cpu }),
			limits,
			language,
			signal,
			hostLimits: false,
			onOutput: (stream, chunk) => {
				const text = decoders[stream].write(chunk);
				if (text) emit({ type: stream, data: text });
			},
		});

		const after = await snapshot(dirs.workspace);
		const diff = changed(before, after);
		const collected = await collectFiles(dirs.workspace, diff.modified.map((m) => m.path), { maxFileBytes: limits.fileBytes });
		emit({
			type: 'result',
			exitCode: r.exitCode,
			signal: r.signal,
			timedOut: r.timedOut,
			killed: r.killed,
			outputFlood: r.outputFlood,
			wallMs: r.wallMs,
			cpuMs: r.cpuMs,
			peakMemoryMb: r.peakMemoryMb,
			stdout: r.stdout,
			stderr: r.stderr,
			files: collected.files.map((f) => ({ path: f.path, data_base64: f.data.toString('base64') })),
			deleted: diff.deleted,
			skipped: collected.skipped,
			isolation: isolationMode,
		});
	} finally {
		await server?.close();
		await fs.rm(root, { recursive: true, force: true }).catch(() => {});
	}
}
