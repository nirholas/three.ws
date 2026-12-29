// Runs every scenario file in a folder as its own eval run and writes one report per file.
//
//   node scripts/run-batch.mjs [folder] [--agent <id>] [--out-dir <dir>] [--fail-under <0..1>] [-- <extra run flags>]
//
// The folder defaults to examples/scenarios. Files run one after another so a rate limit on one
// run does not starve the next. The exit code is 1 when any file fails to run or misses the
// --fail-under pass rate. Extra flags after "--" are passed to `agent-evals run` unchanged.

import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'agent-evals.mjs');

const separator = process.argv.indexOf('--');
const ownArgs = separator === -1 ? process.argv.slice(2) : process.argv.slice(2, separator);
const passThrough = separator === -1 ? [] : process.argv.slice(separator + 1);

const { values, positionals } = parseArgs({
	args: ownArgs,
	allowPositionals: true,
	options: {
		agent: { type: 'string' },
		'out-dir': { type: 'string', default: join(root, 'reports', 'batch') },
		'fail-under': { type: 'string', default: '1' },
	},
});

const folder = resolve(positionals[0] ?? join(root, 'examples', 'scenarios'));
const failUnder = Number(values['fail-under']);
if (!Number.isFinite(failUnder) || failUnder < 0 || failUnder > 1) {
	console.error('--fail-under must be a number from 0 to 1');
	process.exit(2);
}

const files = (await readdir(folder))
	.filter((name) => name.endsWith('.json') || name.endsWith('.csv'))
	.sort();
if (files.length === 0) {
	console.error(`no .json or .csv scenario files in ${folder}`);
	process.exit(2);
}

function runOne(file, out) {
	const args = [cli, 'run', join(folder, file), '--out', out, '--fail-under', String(failUnder)];
	if (values.agent) args.push('--agent', values.agent);
	args.push(...passThrough);
	return new Promise((done) => {
		const child = spawn(process.execPath, args, { stdio: 'inherit', env: process.env });
		child.on('error', () => {
			done(2);
		});
		child.on('exit', (code) => {
			done(code ?? 2);
		});
	});
}

const results = [];
for (const file of files) {
	const out = join(values['out-dir'], `${file.replace(/\.[^.]+$/, '')}.json`);
	console.log(`\n=== ${file} ===`);
	const code = await runOne(file, out);
	let passRate = null;
	if (code === 0 || code === 1) {
		try {
			const report = JSON.parse(await readFile(out, 'utf8'));
			passRate = report.summary.pass_rate_overall;
		} catch {
			passRate = null;
		}
	}
	results.push({ file, code, passRate });
}

console.log('\nBatch summary');
for (const { file, code, passRate } of results) {
	const rate = passRate === null ? 'no report' : `${(passRate * 100).toFixed(0)}% passed`;
	console.log(`  ${code === 0 ? 'ok  ' : 'FAIL'} ${file}: ${rate}`);
}
process.exit(results.every((r) => r.code === 0) ? 0 : 1);
