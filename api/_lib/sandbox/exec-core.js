// The execution core: everything that happens around one program run, shared
// by the backends that run on a machine we control (local, docker) and by the
// runner inside the Cloud Run job (workers/sandbox-runner), so a script behaves
// the same everywhere.
//
//   materialize(dir, files)     write the workspace to disk
//   collectFiles(dir, paths)    read back what the program wrote, symlink-safe
//   snapshot(dir) / changed()   find what the program created or modified
//   programFor(job, paths)      the argv for code in a language, or a terminal command
//   runProcess(opts)            spawn under resource limits, capture capped
//                               output, enforce wall time, sample CPU and memory
//   serveBridge(path, handle)   the local socket `three_ws.tool(...)` talks to
//   isolate(argv, mode)         own network and PID namespace, unprivileged uid
//
// Node builtins and ./paths.js only: the runner image copies this file as is.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { readFileSync, readdirSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

import { STATE_DIR, SandboxPathError, normalizeWorkspacePath } from './paths.js';

const CLOCK_TICKS = 100;
const SAMPLE_MS = 200;
// Output beyond this multiple of the cap is a flood: the program is killed
// instead of being allowed to spin writing into a buffer nobody reads.
const FLOOD_FACTOR = 8;
const MAX_BRIDGE_LINE = 8 * 1024 * 1024;

/**
 * Write `[{ path, data }]` under dir. Every path goes through the workspace
 * rules first, so `/workspace/x` lands at `x` and an absolute or `..` path is
 * refused rather than rehomed somewhere the caller did not mean.
 */
export async function materialize(dir, files) {
	const root = path.resolve(dir);
	await fs.mkdir(root, { recursive: true });
	for (const f of files) {
		const rel = normalizeWorkspacePath(f.path);
		const abs = path.join(root, rel);
		if (!abs.startsWith(root + path.sep)) throw new SandboxPathError(`refusing to write outside the workspace: ${f.path}`);
		await fs.mkdir(path.dirname(abs), { recursive: true });
		await fs.writeFile(abs, f.data);
	}
}

/**
 * Read files a program left behind, by workspace path. The program is gone by
 * the time this runs but it may have planted symlinks, so each file must be a
 * regular file whose real location is still inside the workspace.
 *
 * @param {string} dir
 * @param {string[]} paths
 * @param {{ maxFileBytes?: number }} [o]
 * @returns {Promise<{ files: { path: string, data: Buffer }[], skipped: { path: string, reason: string, size?: number }[] }>}
 */
export async function collectFiles(dir, paths, { maxFileBytes = Infinity } = {}) {
	const root = await fs.realpath(dir);
	const files = [];
	const skipped = [];
	for (const p of paths) {
		let rel;
		try {
			rel = normalizeWorkspacePath(p);
		} catch {
			skipped.push({ path: p, reason: 'bad_path' });
			continue;
		}
		const abs = path.join(root, rel);
		let real;
		try {
			real = await fs.realpath(path.dirname(abs));
		} catch {
			skipped.push({ path: rel, reason: 'missing' });
			continue;
		}
		if (real !== root && !real.startsWith(root + path.sep)) {
			skipped.push({ path: rel, reason: 'outside_workspace' });
			continue;
		}
		let st;
		try {
			st = await fs.lstat(path.join(real, path.basename(abs)));
		} catch {
			skipped.push({ path: rel, reason: 'missing' });
			continue;
		}
		if (!st.isFile()) {
			skipped.push({ path: rel, reason: 'not_a_regular_file' });
			continue;
		}
		if (st.size > maxFileBytes) {
			skipped.push({ path: rel, reason: 'too_large', size: st.size });
			continue;
		}
		files.push({ path: rel, data: await fs.readFile(path.join(real, path.basename(abs))) });
	}
	return { files, skipped };
}

/** Map of relative path → { size, hash } for every regular file under dir. Symlinks are skipped. */
export async function snapshot(dir) {
	const out = new Map();
	async function walk(abs, rel) {
		let entries;
		try {
			entries = await fs.readdir(abs, { withFileTypes: true });
		} catch (err) {
			if (err.code === 'ENOENT' || err.code === 'EACCES') return;
			throw err;
		}
		for (const ent of entries) {
			const a = path.join(abs, ent.name);
			const r = rel ? `${rel}/${ent.name}` : ent.name;
			if (ent.isDirectory()) await walk(a, r);
			else if (ent.isFile()) {
				const data = await fs.readFile(a);
				out.set(r, { size: data.length, hash: createHash('sha1').update(data).digest('hex') });
			}
		}
	}
	await walk(dir, '');
	return out;
}

/** Paths that are new or whose content changed between two snapshots, plus the ones deleted. */
export function changed(before, after) {
	const modified = [];
	for (const [p, meta] of after) {
		const prev = before.get(p);
		if (!prev || prev.hash !== meta.hash) modified.push({ path: p, size: meta.size });
	}
	const deleted = [...before.keys()].filter((p) => !after.has(p));
	return { modified, deleted };
}

/**
 * The bash program behind the `terminal` tool. The session (working directory
 * and exported variables) is restored from the workspace before the command
 * and saved back after it, so it persists across calls, executions and
 * backends: it lives in the workspace like any other file.
 * @param {string} command
 */
export function terminalScript(command) {
	return [
		'WS="$THREE_WS_WORKSPACE"',
		`mkdir -p "$WS/${STATE_DIR}"`,
		`if [ -f "$WS/${STATE_DIR}/terminal.env" ]; then . "$WS/${STATE_DIR}/terminal.env" 2>/dev/null; fi`,
		`__cwd=$(cat "$WS/${STATE_DIR}/terminal.cwd" 2>/dev/null || true)`,
		// The workspace keeps files only (an object store has no empty
		// directories), so an empty working directory is recreated on restore.
		'if [ -n "$__cwd" ] && [ "$__cwd" != . ]; then mkdir -p "$WS/$__cwd" 2>/dev/null; fi',
		'cd "$WS/${__cwd:-.}" 2>/dev/null || cd "$WS"',
		'__three_ws_save() {',
		'  __rc=$?',
		'  case "$PWD" in "$WS") __rel=. ;; "$WS"/*) __rel="${PWD#"$WS"/}" ;; *) __rel=. ;; esac',
		`  printf '%s' "$__rel" > "$WS/${STATE_DIR}/terminal.cwd"`,
		`  export -p | grep -v -E '^(declare -x|export) (THREE_WS_[A-Z_]*|PWD|OLDPWD|SHLVL|_|HOME|PATH|PYTHONPATH|NODE_PATH|TMPDIR|MPLBACKEND|MPLCONFIGDIR|PYTHONUNBUFFERED)(=|$)' > "$WS/${STATE_DIR}/terminal.env" || true`,
		'  exit $__rc',
		'}',
		'trap __three_ws_save EXIT',
		command,
		'',
	].join('\n');
}

/** The file the program source is written to, per language. */
export const SOURCE_FILE = { python: 'main.py', javascript: 'main.mjs', bash: 'main.sh', terminal: 'terminal.sh' };

/**
 * argv for a job. `programPath` is where the source was written.
 * @param {{ kind: 'code'|'terminal', language?: string }} job
 * @param {{ programPath: string, memoryMb: number }} o
 */
export function programFor(job, { programPath, memoryMb }) {
	if (job.kind === 'terminal') return ['bash', programPath];
	switch (job.language) {
		case 'python':
			return ['python3', '-u', programPath];
		case 'javascript':
			return ['node', `--max-old-space-size=${Math.max(64, Math.floor(memoryMb * 0.75))}`, programPath];
		case 'bash':
			return ['bash', programPath];
		default:
			throw new Error(`unsupported language: ${job.language}`);
	}
}

let _prlimit;
function hasPrlimit() {
	if (_prlimit === undefined) {
		try {
			_prlimit = spawnSync('prlimit', ['--version'], { stdio: 'ignore' }).status === 0;
		} catch {
			_prlimit = false;
		}
	}
	return _prlimit;
}

/**
 * Wrap argv with kernel resource limits: CPU seconds, largest file, address
 * space (skipped for node, whose heap cap is --max-old-space-size and which
 * reserves far more address space than it uses), and optionally process count.
 */
export function withLimits(argv, { limits, nproc = null, language }) {
	const cpuSeconds = Math.ceil(limits.wallSeconds * limits.cpu) + 5;
	const asBytes = (limits.memoryMb * 2 + 512) * 1024 * 1024;
	const useAs = language !== 'javascript';
	if (hasPrlimit()) {
		const flags = [`--cpu=${cpuSeconds}`, `--fsize=${limits.fileBytes}`];
		if (useAs) flags.push(`--as=${asBytes}`);
		if (nproc) flags.push(`--nproc=${nproc}`);
		return ['prlimit', ...flags, '--', ...argv];
	}
	const lines = [`ulimit -t ${cpuSeconds} 2>/dev/null`, `ulimit -f ${Math.ceil(limits.fileBytes / 512)} 2>/dev/null`];
	if (useAs) lines.push(`ulimit -v ${Math.floor(asBytes / 1024)} 2>/dev/null`);
	if (nproc) lines.push(`ulimit -u ${nproc} 2>/dev/null`);
	return ['/bin/sh', '-c', `${lines.join('; ')}; exec "$@"`, 'sandbox', ...argv];
}

// ── isolation ───────────────────────────────────────────────────────────────
//
// A program gets its own network namespace (no interface but a downed
// loopback, so nothing it opens can leave the machine: the bridge socket is its
// only way out), its own PID namespace (it cannot see or signal the process
// that launched it, or read that process's environment through /proc), and
// runs as an unprivileged uid with no-new-privs and no capabilities.
//
//   'root'    the launcher is root: unshare the namespaces, then drop to
//             nobody with setpriv, clearing groups and every capability.
//   'userns'  the launcher is not root: an unprivileged user namespace maps
//             the program to nobody, which gives the same network and PID
//             isolation without any privilege on the host.
//
// detectIsolation() probes each mode with a real child and keeps the first
// whose child sees no network interface but loopback (and the kernel fallback
// tunnels), has no route and runs as nobody. A caller that gets null
// must refuse to run untrusted code.

export const SANDBOX_UID = 65534;

/** argv that runs `argv` isolated under `mode`. */
export function isolate(argv, mode) {
	const ns = ['--net', '--pid', '--ipc', '--uts', '--fork', '--kill-child', '--mount-proc'];
	if (mode === 'root') {
		return [
			'unshare',
			...ns,
			'--',
			'setpriv',
			`--reuid=${SANDBOX_UID}`,
			`--regid=${SANDBOX_UID}`,
			'--clear-groups',
			'--no-new-privs',
			'--inh-caps=-all',
			'--bounding-set=-all',
			'--',
			...argv,
		];
	}
	if (mode === 'userns') {
		return ['unshare', '--user', `--map-user=${SANDBOX_UID}`, `--map-group=${SANDBOX_UID}`, ...ns, '--', 'setpriv', '--no-new-privs', '--', ...argv];
	}
	throw new Error(`unknown isolation mode: ${mode}`);
}

// The kernel creates these fallback tunnel devices in EVERY new network
// namespace when the matching tunnel module is loaded (Cloud Run gen2 loads
// ipip and ip6_tunnel, so a fresh namespace there lists tunl0 and ip6tnl0).
// They start down with no address and no peer, and the sandboxed program has
// no capability to configure them, so they cannot carry a packet. The probe
// also requires an empty route table, which is what actually makes the
// namespace a dead end.
const FALLBACK_TUNNELS = new Set(['tunl0', 'sit0', 'ip6tnl0', 'gre0', 'gretap0', 'erspan0', 'ip6gre0', 'ip_vti0', 'ip6_vti0']);

/** Whether `/proc/net/dev` text lists any interface other than loopback and the kernel's fallback tunnels. */
export function hasExternalInterface(procNetDev) {
	return String(procNetDev)
		.split('\n')
		.slice(2)
		.map((l) => l.split(':')[0].trim())
		.some((name) => name && name !== 'lo' && !FALLBACK_TUNNELS.has(name));
}

/** Whether `/proc/net/route` text holds any IPv4 route. */
export function hasRoute(procNetRoute) {
	return String(procNetRoute)
		.split('\n')
		.slice(1)
		.some((l) => l.trim());
}

/**
 * Probe the isolation modes this host supports, best first.
 * @param {{ modes?: string[] }} [o]
 * @returns {{ mode: string|null, tried: { mode: string, ok: boolean, reason: string }[] }}
 */
export function detectIsolation({ modes } = {}) {
	const order = modes || (typeof process.getuid === 'function' && process.getuid() === 0 ? ['root', 'userns'] : ['userns']);
	const tried = [];
	for (const mode of order) {
		const argv = isolate(['/bin/sh', '-c', 'cat /proc/net/dev; echo @@route; cat /proc/net/route; echo @@uid; id -u'], mode);
		const r = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', timeout: 10_000 });
		if (r.status !== 0) {
			tried.push({ mode, ok: false, reason: (r.stderr || r.error?.message || `exit ${r.status}`).trim().slice(0, 200) });
			continue;
		}
		const [dev = '', rest = ''] = r.stdout.split('@@route\n');
		const [routes = '', uidText = ''] = rest.split('@@uid\n');
		const uid = Number(uidText.trim());
		if (hasExternalInterface(dev)) {
			const names = dev.split('\n').slice(2).map((l) => l.split(':')[0].trim()).filter(Boolean);
			tried.push({ mode, ok: false, reason: `the child still saw a network interface (${names.join(', ')})` });
			continue;
		}
		if (hasRoute(routes)) {
			tried.push({ mode, ok: false, reason: 'the child still had a route out' });
			continue;
		}
		if (uid !== SANDBOX_UID) {
			tried.push({ mode, ok: false, reason: `the child ran as uid ${uid}, not ${SANDBOX_UID}` });
			continue;
		}
		tried.push({ mode, ok: true, reason: 'no network interface but loopback; unprivileged uid' });
		return { mode, tried };
	}
	return { mode: null, tried };
}

function readProc(pid) {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
		const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
		// utime, stime, and the time of children already reaped (cutime, cstime).
		const ticks = Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14]);
		const status = readFileSync(`/proc/${pid}/status`, 'utf8');
		const hwm = /VmHWM:\s+(\d+)\s+kB/.exec(status);
		return { ticks, hwmKb: hwm ? Number(hwm[1]) : 0 };
	} catch {
		return null;
	}
}

function childrenOf(pid) {
	const out = [];
	try {
		for (const tid of readdirSync(`/proc/${pid}/task`)) {
			const txt = readFileSync(`/proc/${pid}/task/${tid}/children`, 'utf8').trim();
			if (txt) for (const c of txt.split(/\s+/)) out.push(Number(c));
		}
	} catch {
		/* the process exited between the listing and the read */
	}
	return out;
}

/**
 * CPU time and resident memory of a process and everything under it. The
 * program is usually not the direct child (prlimit, unshare and setpriv sit in
 * between, and a script may fork), so the whole tree is measured.
 */
function sampleTree(rootPid) {
	let ticks = 0;
	let hwmKb = 0;
	let seen = 0;
	const stack = [rootPid];
	while (stack.length && seen < 512) {
		const pid = stack.pop();
		const p = readProc(pid);
		if (!p) continue;
		seen++;
		ticks += p.ticks;
		hwmKb += p.hwmKb;
		stack.push(...childrenOf(pid));
	}
	return seen ? { cpuMs: (ticks * 1000) / CLOCK_TICKS, peakKb: hwmKb } : null;
}

/** Keep the first 40% and the last 60% of a stream up to `cap` bytes. */
export class CappedBuffer {
	constructor(cap) {
		this.cap = cap;
		this.head = [];
		this.headBytes = 0;
		this.tail = Buffer.alloc(0);
		this.total = 0;
	}
	push(chunk) {
		this.total += chunk.length;
		const headRoom = Math.floor(this.cap * 0.4) - this.headBytes;
		if (headRoom > 0) {
			const take = chunk.subarray(0, headRoom);
			this.head.push(take);
			this.headBytes += take.length;
			chunk = chunk.subarray(take.length);
		}
		if (chunk.length) {
			const tailCap = this.cap - Math.floor(this.cap * 0.4);
			const joined = Buffer.concat([this.tail, chunk]);
			this.tail = joined.length > tailCap ? joined.subarray(joined.length - tailCap) : joined;
		}
	}
	result() {
		const head = Buffer.concat(this.head);
		const kept = head.length + this.tail.length;
		const truncated = this.total > kept;
		const text = truncated
			? `${head.toString()}\n[... ${this.total - kept} bytes omitted ...]\n${this.tail.toString()}`
			: Buffer.concat([head, this.tail]).toString();
		return { text, truncated, bytes: this.total };
	}
}

/**
 * Spawn a program under limits and wait for it.
 *
 * @param {object} o
 * @param {string[]} o.argv
 * @param {string} o.cwd
 * @param {Record<string,string>} o.env         the complete environment (nothing is inherited)
 * @param {object} o.limits                      from limitsFor()
 * @param {string} [o.language]
 * @param {number} [o.uid]                       drop to this uid (runner only)
 * @param {number} [o.gid]
 * @param {number} [o.nproc]
 * @param {AbortSignal} [o.signal]               kill switch
 * @param {(stream: 'stdout'|'stderr', chunk: Buffer) => void} [o.onOutput]  live output, uncapped by the buffers
 * @returns {Promise<{ exitCode: number|null, signal: string|null, stdout: object, stderr: object,
 *   timedOut: boolean, killed: boolean, outputFlood: boolean, wallMs: number, cpuMs: number|null, peakMemoryMb: number|null }>}
 */
export function runProcess({ argv, cwd, env, limits, language, uid, gid, nproc, signal, hostLimits = true, onKill = null, onOutput = null }) {
	// hostLimits=false: the argv is a launcher (the docker CLI) whose own limits
	// are enforced elsewhere; kernel rlimits on the launcher would only break it.
	const wrapped = hostLimits ? withLimits(argv, { limits, nproc, language }) : argv;
	const started = Date.now();
	return new Promise((resolve) => {
		const child = spawn(wrapped[0], wrapped.slice(1), {
			cwd,
			env,
			detached: true,
			stdio: ['ignore', 'pipe', 'pipe'],
			...(Number.isInteger(uid) ? { uid } : {}),
			...(Number.isInteger(gid) ? { gid } : {}),
		});
		const out = new CappedBuffer(limits.outputBytes);
		const err = new CappedBuffer(limits.outputBytes);
		let timedOut = false;
		let killed = false;
		let outputFlood = false;
		let cpuMs = null;
		let peakKb = 0;
		let done = false;

		const killTree = () => {
			if (onKill) Promise.resolve().then(onKill).catch(() => {});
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
		const floodCheck = () => {
			if (!outputFlood && out.total + err.total > limits.outputBytes * FLOOD_FACTOR) {
				outputFlood = true;
				killTree();
			}
		};
		const emit = (stream, c) => {
			if (!onOutput || outputFlood) return;
			try {
				onOutput(stream, c);
			} catch {
				/* a listener that throws must not take the run down with it */
			}
		};
		child.stdout.on('data', (c) => {
			out.push(c);
			emit('stdout', c);
			floodCheck();
		});
		child.stderr.on('data', (c) => {
			err.push(c);
			emit('stderr', c);
			floodCheck();
		});

		const wallTimer = setTimeout(() => {
			timedOut = true;
			killTree();
		}, limits.wallSeconds * 1000);
		const sampler = setInterval(() => {
			const s = child.pid ? sampleTree(child.pid) : null;
			if (s) {
				cpuMs = Math.max(cpuMs || 0, s.cpuMs);
				peakKb = Math.max(peakKb, s.peakKb);
			}
		}, SAMPLE_MS);
		const onAbort = () => {
			killed = true;
			killTree();
		};
		signal?.addEventListener('abort', onAbort, { once: true });

		const finish = (exitCode, sig, spawnError) => {
			if (done) return;
			done = true;
			clearTimeout(wallTimer);
			clearInterval(sampler);
			signal?.removeEventListener('abort', onAbort);
			if (spawnError) err.push(Buffer.from(`failed to start ${argv[0]}: ${spawnError.message}\n`));
			resolve({
				exitCode: spawnError ? 127 : exitCode,
				signal: sig,
				stdout: out.result(),
				stderr: err.result(),
				timedOut,
				killed,
				outputFlood,
				wallMs: Date.now() - started,
				cpuMs: cpuMs == null ? null : Math.round(cpuMs),
				peakMemoryMb: peakKb ? Math.round(peakKb / 1024) : null,
			});
		};
		child.on('error', (e) => finish(null, null, e));
		child.on('close', (code, sig) => finish(code, sig, null));
	});
}

/**
 * Speak the bridge protocol on one duplex stream: one JSON object per line in
 * each direction; requests carry an `id` the response echoes, so a client may
 * keep several calls in flight on one connection. Used for the local unix
 * socket and for a socket forwarded over ssh.
 * @param {import('node:stream').Duplex} conn
 * @param {(msg: object) => Promise<object>} handle  resolves to the response body
 */
export function handleBridgeStream(conn, handle) {
	let buf = '';
	conn.setEncoding?.('utf8');
	const send = (obj) => {
		if (!conn.destroyed) conn.write(`${JSON.stringify(obj)}\n`);
	};
	conn.on('data', (chunk) => {
		buf += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
		if (buf.length > MAX_BRIDGE_LINE) {
			buf = '';
			send({ ok: false, error: { code: 'too_large', message: 'bridge request larger than 8 MB' } });
			conn.end();
			return;
		}
		let nl;
		while ((nl = buf.indexOf('\n')) >= 0) {
			const line = buf.slice(0, nl);
			buf = buf.slice(nl + 1);
			if (!line.trim()) continue;
			let msg;
			try {
				msg = JSON.parse(line);
			} catch {
				send({ ok: false, error: { code: 'bad_json', message: 'bridge request is not JSON' } });
				continue;
			}
			Promise.resolve()
				.then(() => handle(msg))
				.catch((e) => ({ ok: false, error: { code: e?.code || 'bridge_error', message: String(e?.message || e).slice(0, 500) } }))
				.then((body) => send({ id: msg.id ?? null, ...body }));
		}
	});
	conn.on('error', () => {});
}

/**
 * Serve the bridge on a unix socket (see handleBridgeStream for the protocol).
 * @param {string} socketPath
 * @param {(msg: object) => Promise<object>} handle
 */
export async function serveBridge(socketPath, handle) {
	await fs.rm(socketPath, { force: true });
	const server = net.createServer((conn) => handleBridgeStream(conn, handle));
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(socketPath, resolve);
	});
	await fs.chmod(socketPath, 0o666);
	return {
		close: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				fs.rm(socketPath, { force: true }).catch(() => {});
			}),
	};
}

/**
 * The environment a sandboxed program sees. Nothing leaks in from the host:
 * no credentials, no cloud metadata variables, no API keys.
 */
export function programEnv({ workspace, socketPath, clientsDir, tmpDir, cpu, extra = {} }) {
	const threads = String(Math.max(1, cpu || 1));
	return {
		PATH: '/usr/local/bin:/usr/bin:/bin',
		HOME: workspace,
		LANG: 'C.UTF-8',
		LC_ALL: 'C.UTF-8',
		TMPDIR: tmpDir,
		THREE_WS_WORKSPACE: workspace,
		THREE_WS_SOCKET: socketPath,
		PYTHONPATH: path.join(clientsDir, 'python'),
		NODE_PATH: path.join(clientsDir, 'node'),
		PYTHONUNBUFFERED: '1',
		PYTHONDONTWRITEBYTECODE: '1',
		MPLBACKEND: 'Agg',
		MPLCONFIGDIR: path.join(tmpDir, 'mpl'),
		OPENBLAS_NUM_THREADS: threads,
		OMP_NUM_THREADS: threads,
		MKL_NUM_THREADS: threads,
		...extra,
	};
}
