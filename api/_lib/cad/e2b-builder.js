// CAD Forge's E2B builder: one E2B Firecracker microVM per build.
//
// The template (scripts/build-e2b-cad-template.mjs) is the cad-forge worker
// image with its server already running: uvicorn on loopback, the warm pool's
// sandbox children parked with build123d and OpenCascade imported, snapshotted
// by E2B in that state. Each build resumes a fresh VM from the snapshot, hands
// the program to workers/cad-forge/e2b_build.py, reads the worker's verdict
// back and kills the VM. The worker's own four layers (static policy, seccomp,
// uid nobody, rlimits) still apply inside; the VM is a fifth.
//
// The VM has no egress at all and no reachable ports: a CAD program needs
// nothing from outside, and the worker inside is only for this one build.
//
// It answers exactly like the Cloud Run worker (forge.js buildProgram), so
// forge.js can use either and fail over between them. A build is a pure
// function of its program, so running it again elsewhere is always safe.

import { CadForgeError } from './errors.js';

export const CAD_E2B_TEMPLATE_DEFAULT = 'three-ws-cad-forge';

const JOB_FILE = '/tmp/cad-job.json';
const RESULT_FILE = '/tmp/cad-result.json';
const CLIENT = 'python3 /app/e2b_build.py';
// The worker kills a build at 60 s and the client waits 90 s for it; the
// command gets a little longer, and the VM outlives both so the result can be
// read back before E2B reclaims it.
const COMMAND_TIMEOUT_MS = 100_000;
const SANDBOX_LIFE_MS = 150_000;
const DETAIL_CHARS = 300;

const RETRY = 'The CAD builder could not run this build. Try again in a moment.';

export function cadE2bConfigured() {
	return Boolean(process.env.E2B_API_KEY) && process.env.CAD_FORGE_E2B !== '0';
}

export function cadE2bTemplate() {
	return process.env.CAD_FORGE_E2B_TEMPLATE || CAD_E2B_TEMPLATE_DEFAULT;
}

/** Sandbox.create options for one build (exported for tests). */
export function cadE2bCreateOptions({ apiKey, allTraffic = '0.0.0.0/0' }) {
	return {
		apiKey,
		timeoutMs: SANDBOX_LIFE_MS,
		metadata: { service: 'three-ws-cad-forge' },
		network: { denyOut: [allTraffic], allowPublicTraffic: false, exposeLocalhostPorts: false },
	};
}

const clip = (v) => String(v?.message ?? v ?? '').trim().slice(0, DETAIL_CHARS);

/** Map a Sandbox.create failure to the error the CAD routes report. */
export function cadE2bCreateFailure(err, template) {
	const name = err?.name || '';
	if (name === 'AuthenticationError') return new CadForgeError('builder_failed', RETRY, 503, `e2b refused the API key: ${clip(err)}`);
	if (name === 'TemplateNotFoundError' || (name === 'NotFoundError' && /template/i.test(clip(err)))) {
		return new CadForgeError('builder_failed', RETRY, 503, `e2b template ${template} does not exist on this team: build it with npm run cad:e2b:template`);
	}
	if (name === 'RateLimitError' || name === 'ServiceBusyError') return new CadForgeError('builder_busy', 'Every CAD builder is busy. Try again in a moment.', 503, `e2b: ${clip(err)}`);
	return new CadForgeError('builder_unreachable', 'The CAD builder did not respond. Try again in a moment.', 503, `e2b: ${clip(err)}`);
}

let _sdk = null;
/** The SDK, loaded on first use so an instance that never builds on E2B never pays for it. */
function e2bSdk() {
	_sdk ||= import('e2b');
	return _sdk;
}

/**
 * Build a program in a fresh microVM. Resolves to the worker's verdict
 * ({ ok:true, metrics, artifacts, ... } or { ok:false, error }) plus
 * `builder: 'e2b'` and `builder_ms`, the whole round trip. Throws
 * CadForgeError only when the builder itself could not run the build.
 */
export async function buildOnE2B(code, { sdk = null } = {}) {
	if (!cadE2bConfigured()) throw new CadForgeError('unconfigured', 'The CAD builder is not configured on this deployment.', 503);
	const { Sandbox, ALL_TRAFFIC } = sdk || (await e2bSdk());
	const template = cadE2bTemplate();
	const started = Date.now();
	let sbx;
	try {
		sbx = await Sandbox.create(template, cadE2bCreateOptions({ apiKey: process.env.E2B_API_KEY, allTraffic: ALL_TRAFFIC }));
	} catch (err) {
		throw cadE2bCreateFailure(err, template);
	}
	try {
		await sbx.files.write(JOB_FILE, JSON.stringify({ code }), { user: 'root' });
		try {
			await sbx.commands.run(CLIENT, { user: 'root', cwd: '/app', timeoutMs: COMMAND_TIMEOUT_MS });
		} catch (err) {
			// A non-zero exit is the client reporting that the worker inside could
			// not run the build (its exit code says why); anything else is the
			// connection to the VM breaking.
			if (err?.name === 'CommandExitError') {
				throw new CadForgeError('builder_failed', RETRY, 503, `e2b client exit ${err.exitCode}: ${clip(err.stderr || err.error)}`);
			}
			throw new CadForgeError('builder_unreachable', 'The CAD builder did not respond. Try again in a moment.', 503, `e2b: ${clip(err)}`);
		}
		const raw = await sbx.files.read(RESULT_FILE, { format: 'bytes', user: 'root' });
		const verdict = JSON.parse(Buffer.from(raw).toString('utf8'));
		return { ...verdict, builder: 'e2b', builder_ms: Date.now() - started };
	} catch (err) {
		if (err instanceof CadForgeError) throw err;
		throw new CadForgeError('builder_failed', RETRY, 503, `e2b: ${clip(err)}`);
	} finally {
		await sbx.kill().catch(() => {});
	}
}
