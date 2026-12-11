#!/usr/bin/env node
// Build the E2B template CAD Forge's `e2b` builder boots, then prove it builds
// a real part through the real builder code.
//
//   npm run cad:e2b:template              build, then smoke-test
//   npm run cad:e2b:template -- --smoke   smoke-test only (template already built)
//
// Needs E2B_API_KEY (the team key from the E2B dashboard).
//
// The template is workers/cad-forge/Dockerfile with its CMD dropped, so the
// Cloud Run worker and the microVM run byte-identical worker code, kernel and
// sandbox. Its build gate (the policy tests and real escape attempts) runs
// inside E2B's builder too. On top of the image:
//
//   - a bearer key is generated into /etc/cad-forge/key (root, 0600): it never
//     leaves the VM, and the sandbox children (uid nobody) cannot read it;
//   - the worker is started on 127.0.0.1:8080 as the start command, and the
//     ready check waits until the warm pool is full (build123d and OpenCascade
//     imported in every parked child). E2B snapshots the VM at that moment, so
//     every build resumes with a warm kernel.
//
// The smoke test calls buildOnE2B with a real build123d program, then checks
// the verdict: a valid solid of the right size, every artifact present, and
// seccomp loaded inside the VM.

import { CAD_E2B_TEMPLATE_DEFAULT, buildOnE2B, cadE2bTemplate } from '../api/_lib/cad/e2b-builder.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTEXT = path.join(ROOT, 'workers/cad-forge');

// The worker's defaults: two builds at once, two warm children.
const CPU = 2;
const MEMORY_MB = 4096;

const KEY_CMD =
	'mkdir -p /etc/cad-forge && python3 -c "import secrets; print(secrets.token_urlsafe(32))" > /etc/cad-forge/key && chmod 600 /etc/cad-forge/key';
const START_CMD = 'cd /app && API_KEY="$(cat /etc/cad-forge/key)" exec uvicorn main:app --host 127.0.0.1 --port 8080 --workers 1';
const READY_CMD =
	'python3 -c "import json, sys, urllib.request; h = json.load(urllib.request.urlopen(\'http://127.0.0.1:8080/health\', timeout=2)); sys.exit(0 if h[\'warm\'] >= h[\'max_concurrent\'] else 1)"';

const SMOKE_CODE = `from build123d import *

# A 40 x 20 x 5 mm plate with a 6 mm hole through the middle.
with BuildPart() as plate:
    Box(40, 20, 5)
    Hole(radius=3)
result = plate.part
`;

/** The worker Dockerfile as an E2B template base: everything but the server start. */
export function templateDockerfile(text) {
	return text
		.split('\n')
		.filter((line) => !/^\s*(CMD|ENTRYPOINT|EXPOSE)\b/i.test(line))
		.join('\n');
}

async function build(name) {
	const { Template, defaultBuildLogger } = await import('e2b');
	const dockerfile = templateDockerfile(await fs.readFile(path.join(CONTEXT, 'Dockerfile'), 'utf8'));
	console.log(`building ${name} (${CPU} vCPU, ${MEMORY_MB} MiB) from workers/cad-forge/Dockerfile`);
	const template = Template({ fileContextPath: CONTEXT })
		.fromDockerfile(dockerfile)
		.setUser('root')
		.runCmd(KEY_CMD)
		.setStartCmd(START_CMD, READY_CMD);
	const info = await Template.build(template, name, { cpuCount: CPU, memoryMB: MEMORY_MB, onBuildLogs: defaultBuildLogger() });
	console.log(`built ${name}: template ${info.templateId}, build ${info.buildId}`);
}

async function smoke(name) {
	const started = Date.now();
	const v = await buildOnE2B(SMOKE_CODE);
	const problems = [];
	if (!v.ok) problems.push(`the build failed: ${JSON.stringify(v.error)}`);
	const size = v.metrics?.size_mm || [];
	const want = [40, 20, 5];
	if (size.length !== 3 || size.some((d, i) => Math.abs(d - want[i]) > 0.01)) problems.push(`size ${JSON.stringify(size)}, expected ${JSON.stringify(want)}`);
	if (!v.metrics?.valid) problems.push('the kernel did not report a valid solid');
	for (const k of ['step', 'stl', 'glb', 'thumb_svg', 'drawing_svg']) if (!v.artifacts?.[k]) problems.push(`no ${k} artifact`);
	if (v.seccomp !== true) problems.push('seccomp did not load inside the microVM');
	const line = `${name}: ${v.builder}, worker ${v.elapsed_s}s, round trip ${v.builder_ms} ms (${Date.now() - started} ms end to end)`;
	if (problems.length) {
		console.error(`FAIL ${line}\n  ${problems.join('\n  ')}`);
		process.exit(1);
	}
	console.log(`ok   ${line}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	if (!process.env.E2B_API_KEY) {
		console.error('E2B_API_KEY is not set. Copy the team API key from https://e2b.dev/dashboard (Keys) and export it, then rerun.');
		process.exit(2);
	}
	const name = cadE2bTemplate();
	if (name !== CAD_E2B_TEMPLATE_DEFAULT) console.log(`template name from CAD_FORGE_E2B_TEMPLATE: ${name}`);
	if (!process.argv.includes('--smoke')) await build(name);
	await smoke(name);
}
