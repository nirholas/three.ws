#!/usr/bin/env node
// Runs this package inside a real self-hosted n8n (Docker) against three.ws.
//
//   THREE_WS_API_KEY=... pnpm run e2e          execute examples/three-ws-tour.workflow.json headless
//   THREE_WS_API_KEY=... pnpm run e2e -- --ui  start n8n on http://localhost:5678 with the node
//                                              installed and the tour imported (demo recording)
//
// The package is built and packed exactly as npm would publish it, then unpacked
// where n8n keeps installed community nodes. Set DOCKER="sudo docker" when the
// Docker socket needs root, and N8N_IMAGE to try another n8n release.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ui = process.argv.includes('--ui');
const image = process.env.N8N_IMAGE || 'n8nio/n8n:2.49.8';
const docker = (process.env.DOCKER || 'docker').split(' ');
const key = process.env.THREE_WS_API_KEY;
if (!key) {
	console.error(
		'Set THREE_WS_API_KEY to a three.ws API key (https://three.ws/dashboard/api-keys).',
	);
	process.exit(1);
}

const pkg = JSON.parse(execFileSync('npm', ['pkg', 'get', 'name', 'version'], { cwd: root }));
const work = mkdtempSync(join(tmpdir(), 'n8n-three-ws-'));
const data = join(work, 'data');
const input = join(work, 'in');
const installed = join(data, 'nodes', 'node_modules', pkg.name);
mkdirSync(installed, { recursive: true });
mkdirSync(input);

execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
execFileSync('npm', ['pack', '--pack-destination', work], { cwd: root, stdio: 'ignore' });
const tarball = readdirSync(work).find((f) => f.endsWith('.tgz'));
execFileSync('tar', ['xzf', join(work, tarball), '-C', installed, '--strip-components=1']);
writeFileSync(
	join(data, 'nodes', 'package.json'),
	JSON.stringify({
		name: 'installed-nodes',
		private: true,
		dependencies: { [pkg.name]: pkg.version },
	}),
);
writeFileSync(
	join(input, 'cred.json'),
	JSON.stringify([
		{ id: 'threewsTourCred', name: 'three.ws API', type: 'threeWsApi', data: { apiKey: key } },
	]),
);
execFileSync('cp', [
	join(root, 'examples', 'three-ws-tour.workflow.json'),
	join(input, 'workflow.json'),
]);

// Run n8n as the invoking user so the files it writes stay removable.
const env = [
	'--user',
	`${process.getuid()}:${process.getgid()}`,
	'-e',
	'N8N_USER_FOLDER=/home/node',
	'-e',
	'N8N_ENCRYPTION_KEY=three-ws-e2e-local',
	'-e',
	'N8N_DIAGNOSTICS_ENABLED=false',
	'-e',
	'N8N_RUNNERS_ENABLED=false',
];
const mounts = ['-v', `${data}:/home/node/.n8n`, '-v', `${input}:/in`];
const n8n = (args, capture) =>
	spawnSync(
		docker[0],
		[...docker.slice(1), 'run', '--rm', ...mounts, ...env, '--entrypoint', 'n8n', image, ...args],
		{
			encoding: 'utf8',
			stdio: capture ? 'pipe' : 'inherit',
			maxBuffer: 64 * 1024 * 1024,
		},
	);

const check = (result, what) => {
	if (result.status !== 0) {
		console.error(`${what} failed.\n${result.stderr ?? ''}${result.stdout ?? ''}`.trim());
		process.exit(1);
	}
};
check(n8n(['import:credentials', '--input=/in/cred.json'], true), 'Importing the credential');
rmSync(join(input, 'cred.json'));
check(n8n(['import:workflow', '--input=/in/workflow.json'], true), 'Importing the tour workflow');

if (ui) {
	console.log(
		`n8n ${image} with ${pkg.name}@${pkg.version}: open http://localhost:5678 (Ctrl+C stops it).`,
	);
	spawnSync(
		docker[0],
		[...docker.slice(1), 'run', '--rm', '-it', '-p', '5678:5678', ...mounts, ...env, image],
		{ stdio: 'inherit' },
	);
	rmSync(work, { recursive: true, force: true });
	process.exit(0);
}

const run = n8n(['execute', '--id', 'threewsTour0001', '--rawOutput'], true);
rmSync(work, { recursive: true, force: true });
const text = run.stdout ?? '';
const start = text.indexOf('{');
if (run.status !== 0 || start < 0) {
	console.error(`The workflow failed in n8n.\n${run.stderr ?? ''}${text}`.trim());
	process.exit(1);
}
const result = JSON.parse(text.slice(start));
const runData = (result.data ?? result).resultData?.runData ?? {};
let failed = false;
for (const [name, runs] of Object.entries(runData)) {
	const items = runs[0]?.data?.main?.[0] ?? [];
	const error = runs[0]?.error?.message;
	failed ||= Boolean(error);
	const files = items.flatMap((item) => Object.keys(item.binary ?? {}));
	console.log(
		`${error ? 'FAIL' : 'ok  '} ${name}: ${error ?? `${items.length} item(s)`}${files.length ? `, images ${files.join(' ')}` : ''}`,
	);
}
process.exit(failed ? 1 : 0);
