// --prod-env in scripts/grok-eval-ref-image.mjs copies the image, storage,
// TRELLIS and vision env from the three-ws-api Cloud Run service, overwriting
// the shell. The xAI key is the exception: the operator passes it to one
// command from a local file, so a key already in the shell must survive the
// load, and the service's copy (if one ever exists) must not even be read.
// The script must also never tell the operator to install a key on production.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { spawnSync, execFileSync } = vi.hoisted(() => ({ spawnSync: vi.fn(), execFileSync: vi.fn(() => 'abc123\n') }));
vi.mock('node:child_process', () => ({ spawnSync, execFileSync }));

import { loadProdEnv, XAI_KEY_MISSING, REPRODUCE_LINES } from '../scripts/grok-eval-ref-image.mjs';

const NAMES = ['GROK_API_KEY', 'XAI_API_KEY', 'MODEL_TRELLIS_URL', 'GCP_RECONSTRUCTION_KEY', 'NVIDIA_API_KEY'];

const SERVICE_ENV = [
	{ name: 'GROK_API_KEY', value: 'service-grok' },
	{ name: 'XAI_API_KEY', valueFrom: { secretKeyRef: { name: 'xai-secret', key: 'latest' } } },
	{ name: 'MODEL_TRELLIS_URL', value: 'https://trellis.example.run.app' },
	{ name: 'GCP_RECONSTRUCTION_KEY', valueFrom: { secretKeyRef: { name: 'recon-secret', key: 'latest' } } },
	{ name: 'NVIDIA_API_KEY', value: 'service-nvidia' },
];
const SECRETS = { 'xai-secret': 'service-xai', 'recon-secret': 'service-recon' };

function fakeGcloud(_bin, args) {
	if (args[0] === 'run') {
		return { status: 0, stdout: JSON.stringify({ spec: { template: { spec: { containers: [{ env: SERVICE_ENV }] } } } }), stderr: '' };
	}
	if (args[0] === 'secrets') {
		const name = args.find((a) => a.startsWith('--secret=')).slice('--secret='.length);
		return { status: 0, stdout: `${SECRETS[name]}\n`, stderr: '' };
	}
	return { status: 1, stdout: '', stderr: `unexpected gcloud ${args.join(' ')}` };
}

const secretsRead = () => spawnSync.mock.calls.filter(([, args]) => args[0] === 'secrets').map(([, args]) => args.find((a) => a.startsWith('--secret=')).slice('--secret='.length));

describe('grok-eval-ref-image --prod-env', () => {
	let saved;
	beforeEach(() => {
		saved = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
		for (const k of NAMES) delete process.env[k];
		spawnSync.mockReset();
		spawnSync.mockImplementation(fakeGcloud);
	});
	afterEach(() => {
		for (const k of NAMES) {
			if (saved[k] === undefined) delete process.env[k];
			else process.env[k] = saved[k];
		}
	});

	it('keeps the xAI key the shell passed, even when the service carries one', () => {
		process.env.GROK_API_KEY = 'shell-grok';
		loadProdEnv();
		expect(process.env.GROK_API_KEY).toBe('shell-grok');
		expect(process.env.XAI_API_KEY).toBeUndefined();
		expect(secretsRead()).not.toContain('xai-secret');
	});

	it('still loads the TRELLIS and storage env the eval needs from the service', () => {
		process.env.GROK_API_KEY = 'shell-grok';
		process.env.MODEL_TRELLIS_URL = 'http://stale-shell-value';
		loadProdEnv();
		expect(process.env.MODEL_TRELLIS_URL).toBe('https://trellis.example.run.app');
		expect(process.env.GCP_RECONSTRUCTION_KEY).toBe('service-recon');
		expect(process.env.NVIDIA_API_KEY).toBe('service-nvidia');
	});

	it('keeps an XAI_API_KEY alias from the shell the same way', () => {
		process.env.XAI_API_KEY = 'shell-xai';
		loadProdEnv();
		expect(process.env.XAI_API_KEY).toBe('shell-xai');
		expect(process.env.GROK_API_KEY).toBeUndefined();
		expect(secretsRead()).not.toContain('xai-secret');
	});
});

describe('grok-eval-ref-image key wording', () => {
	it('asks for the key in this process and never suggests a production install', () => {
		expect(XAI_KEY_MISSING).toMatch(/this process's environment/);
		for (const text of [XAI_KEY_MISSING, ...REPRODUCE_LINES]) {
			expect(text).not.toMatch(/setup:xai-key|on Cloud Run|on the Cloud Run service/);
			expect(text).not.toMatch(/[\u2013\u2014]/);
		}
	});

	it('shows the one-command form that passes the key from a local file', () => {
		expect(REPRODUCE_LINES.join('\n')).toContain('GROK_API_KEY="$(cat <key file>)" npm run grok:eval-ref-image -- --prod-env --providers xai');
	});
});
