// The runner's entry point inside an E2B microVM (backend `e2b`,
// api/_lib/sandbox/backends.js). One microVM runs exactly one execution:
//
//   node workers/sandbox-runner/exec-cli.mjs <job.json> <result.json>
//
// job.json is { job, limits, bridge: { url, token }, inputDir }: the API wrote
// the workspace files under inputDir before starting this command (binary, so
// nothing is base64'd on the way in). Events go to stdout as NDJSON, one per
// line: `started`, `stdout`, `stderr`, then `done` (the result is in
// result.json, which can hold megabytes of base64 file content and so is not
// streamed) or `error`. The process exits 0 whenever it reported an event, so
// the caller reads the outcome from the events, never from the exit code.
//
// The execution is execute.mjs, the same code the Cloud Run runner uses, so the
// program gets the same namespaces, uid, rlimits and bridge. The microVM adds a
// second wall: its egress is limited to the bridge host by the E2B network
// policy the API sets when it creates the sandbox.

import fs from 'node:fs/promises';
import path from 'node:path';

import { detectIsolation } from '../../api/_lib/sandbox/exec-core.js';
import { normalizeWorkspacePath } from '../../api/_lib/sandbox/paths.js';
import { execute } from './execute.mjs';

const JOBS_DIR = process.env.SANDBOX_JOBS_DIR || '/tmp/sandbox-jobs';

function emit(ev) {
	process.stdout.write(`${JSON.stringify(ev)}\n`);
}

/** Every regular file under dir as { path, data }, workspace-relative. */
export async function readInputDir(dir) {
	const root = path.resolve(dir);
	const out = [];
	const walk = async (abs) => {
		for (const ent of await fs.readdir(abs, { withFileTypes: true })) {
			const p = path.join(abs, ent.name);
			if (ent.isDirectory()) await walk(p);
			else if (ent.isFile()) {
				const rel = normalizeWorkspacePath(path.relative(root, p).split(path.sep).join('/'));
				out.push({ path: rel, data: await fs.readFile(p) });
			}
		}
	};
	await walk(root).catch((err) => {
		if (err.code !== 'ENOENT') throw err;
	});
	return out;
}

async function main() {
	const [jobPath, resultPath] = process.argv.slice(2);
	if (!jobPath || !resultPath) {
		emit({ type: 'error', status: 400, code: 'bad_request', message: 'usage: exec-cli.mjs <job.json> <result.json>' });
		return;
	}
	const ac = new AbortController();
	for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => ac.abort(new Error(`received ${sig}`)));
	try {
		const body = JSON.parse(await fs.readFile(jobPath, 'utf8'));
		await fs.rm(jobPath, { force: true });
		const files = body.inputDir ? await readInputDir(body.inputDir) : [];
		if (body.inputDir) await fs.rm(body.inputDir, { recursive: true, force: true });
		const isolation = detectIsolation();
		let result = null;
		await execute(
			body,
			(ev) => {
				if (ev.type === 'result') result = ev;
				else emit(ev);
			},
			ac.signal,
			{ isolationMode: isolation.mode, jobsDir: JOBS_DIR, files },
		);
		await fs.writeFile(resultPath, JSON.stringify(result));
		emit({ type: 'done', result: resultPath });
	} catch (err) {
		emit({ type: 'error', status: err.status || 500, code: err.code || 'runner_error', message: String(err.message || err).slice(0, 500) });
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
	await main();
}
