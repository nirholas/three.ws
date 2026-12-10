#!/usr/bin/env node
// Build the E2B templates the sandbox's `e2b` backend boots, then prove each
// one runs a real program through the real backend code.
//
//   npm run sandbox:e2b:template                 build s, m and l, then smoke-test each
//   npm run sandbox:e2b:template -- --size s     one size
//   npm run sandbox:e2b:template -- --smoke      smoke-test only (templates already built)
//
// Needs E2B_API_KEY (the team key from the E2B dashboard). The template is the
// sandbox runner image, workers/sandbox-runner/Dockerfile, with its CMD dropped
// (a microVM runs one exec-cli.mjs command per execution, not a server), so the
// Cloud Run runner and the E2B microVM run byte-identical runner code and
// program toolchains. Each size gets the CPU and memory of JOB_SIZES, the same
// sizes the Cloud Run runner services use.
//
// The smoke test calls BACKENDS.e2b.run with a Python job that prints, writes a
// file and checks it has no network, and fails unless all three come back.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCKERFILE = path.join(ROOT, 'workers/sandbox-runner/Dockerfile');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
	const i = args.indexOf(name);
	return i >= 0 ? args[i + 1] : null;
};

if (!process.env.E2B_API_KEY) {
	console.error('E2B_API_KEY is not set. Copy the team API key from https://e2b.dev/dashboard (Keys) and export it, then rerun.');
	process.exit(2);
}

const { JOB_SIZES, limitsFor } = await import('../api/_lib/sandbox/limits.js');
const { sandboxConfig } = await import('../api/_lib/sandbox/config.js');

const sizes = opt('--size') ? [opt('--size')] : Object.keys(JOB_SIZES);
for (const s of sizes) {
	if (!JOB_SIZES[s]) {
		console.error(`unknown size ${s}; one of ${Object.keys(JOB_SIZES).join(', ')}`);
		process.exit(2);
	}
}

/** The runner Dockerfile as an E2B template: everything but the server start. */
function templateDockerfile(text) {
	return text
		.split('\n')
		.filter((line) => !/^\s*(CMD|ENTRYPOINT|EXPOSE)\b/i.test(line))
		.join('\n');
}

async function build() {
	const { Template, defaultBuildLogger } = await import('e2b');
	const dockerfile = templateDockerfile(await fs.readFile(DOCKERFILE, 'utf8'));
	for (const size of sizes) {
		const name = sandboxConfig.e2bTemplateFor(size);
		const { cpu, memoryMb } = JOB_SIZES[size];
		console.log(`\nbuilding ${name} (${cpu} vCPU, ${memoryMb} MiB)`);
		const template = Template({ fileContextPath: ROOT }).fromDockerfile(dockerfile);
		const info = await Template.build(template, name, { cpuCount: cpu, memoryMB: memoryMb, onBuildLogs: defaultBuildLogger() });
		console.log(`built ${name}: template ${info.templateId}, build ${info.buildId}`);
	}
}

const SMOKE_CODE = `
import socket, platform, os
print("hello from", platform.python_version())
open("smoke.txt", "w").write("written in the sandbox")
try:
    socket.create_connection(("1.1.1.1", 53), timeout=3)
    print("NETWORK: reachable")
except OSError as e:
    print("NETWORK: none")
print("uid", os.getuid())
`;

async function smoke() {
	const { BACKENDS } = await import('../api/_lib/sandbox/backends.js');
	const backend = BACKENDS.e2b;
	if (!backend.available()) {
		console.error(`the e2b backend is unavailable: ${backend.unavailableReason()}`);
		process.exit(1);
	}
	const plans = { s: 'free', m: 'pro', l: 'team' };
	let failed = 0;
	for (const size of sizes) {
		const limits = limitsFor(plans[size], { timeoutSeconds: 60 });
		const started = Date.now();
		try {
			const r = await backend.run({
				job: { kind: 'code', language: 'python', code: SMOKE_CODE },
				workspace: { load: async () => [{ path: 'input.txt', data: Buffer.from('from the workspace') }], gcs: null },
				limits,
				bridge: { url: `${sandboxConfig.bridgeOrigin}/api/sandbox/bridge`, token: 'smoke-test-no-bridge-calls' },
				signal: AbortSignal.timeout(limits.wallSeconds * 1000 + 120_000),
				onOutput: null,
			});
			const out = r.stdout.text;
			const wrote = r.files.find((f) => f.path === 'smoke.txt');
			const problems = [];
			if (r.exitCode !== 0) problems.push(`exit ${r.exitCode}: ${r.stderr.text.slice(0, 300)}`);
			if (!/hello from/.test(out)) problems.push('no program output');
			if (!/NETWORK: none/.test(out)) problems.push('the program reached the network');
			if (!/uid 65534/.test(out)) problems.push('the program did not run as uid 65534');
			if (!wrote || wrote.data.toString() !== 'written in the sandbox') problems.push('the written file did not come back');
			const line = `${sandboxConfig.e2bTemplateFor(size)}: ${r.isolation}, ${r.wallMs} ms program, ${Date.now() - started} ms end to end`;
			if (problems.length) {
				failed++;
				console.error(`FAIL ${line}\n  ${problems.join('\n  ')}\n  stdout: ${out.trim()}`);
			} else console.log(`ok   ${line}`);
		} catch (err) {
			failed++;
			console.error(`FAIL ${sandboxConfig.e2bTemplateFor(size)}: ${err.code || ''} ${err.message}`);
		}
	}
	if (failed) process.exit(1);
}

if (!flag('--smoke')) await build();
await smoke();
