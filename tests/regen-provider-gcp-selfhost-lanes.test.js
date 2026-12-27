// The gcp adapter fronts many self-host workers, each behind its own URL env
// var and all behind one auth key. Production on 2026-12-10 had the key and
// MODEL_TRELLIS_URL but no GCP_RECONSTRUCTION_URL (the face-pipeline service is
// off). The platform enumeration demanded the face-pipeline URL before it would
// list gcp at all, so a text avatar never reached the healthy self-host TRELLIS
// lane: its plan held only the HuggingFace Spaces chain, and every
// POST /api/avatars/reconstruct with a prompt answered 502 when those Spaces
// were out of quota (38 in six hours).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { planPromptAvatarLanes, planPhotoAvatarLanes } from '../api/_lib/prompt-avatar.js';

const KEYS = [
	'AVATAR_REGEN_PROVIDER',
	'REPLICATE_API_TOKEN',
	'HF_TOKEN',
	'TRIPO_API_KEY',
	'GCP_RECONSTRUCTION_URL',
	'GCP_RECONSTRUCTION_KEY',
	'RECONSTRUCT_DENSE_URL',
	'MODEL_TRELLIS_URL',
	'MODEL_TRELLIS2_URL',
	'GCP_HUNYUAN3D_URL',
];
const prior = {};
let regen;

beforeEach(async () => {
	for (const k of KEYS) {
		prior[k] = process.env[k];
		delete process.env[k];
	}
	vi.resetModules();
	regen = await import('../api/_lib/regen-provider.js');
});

afterEach(() => {
	for (const k of KEYS) {
		if (prior[k] === undefined) delete process.env[k];
		else process.env[k] = prior[k];
	}
});

describe('gcp platform provider without the face-pipeline URL', () => {
	it('is enumerated when the key and any self-host worker URL are set', async () => {
		process.env.GCP_RECONSTRUCTION_KEY = 'worker-key';
		process.env.MODEL_TRELLIS_URL = 'https://model-trellis.example.run.app';
		const names = (await regen.getRegenProviderCandidates()).map((c) => c.name);
		expect(names).toContain('gcp');
	});

	it('gives a text avatar the self-host TRELLIS lane ahead of HuggingFace', async () => {
		process.env.GCP_RECONSTRUCTION_KEY = 'worker-key';
		process.env.MODEL_TRELLIS_URL = 'https://model-trellis.example.run.app';
		process.env.HF_TOKEN = 'hf_test';
		const platform = await regen.getRegenProviderCandidates();
		const lanes = planPromptAvatarLanes({ platform, country: 'US' }).map((l) => l.lane);
		expect(lanes).toEqual(['trellis_selfhost', 'huggingface']);
	});

	it('resolves a provider for a mode it can serve and none for the face pipeline', async () => {
		process.env.GCP_RECONSTRUCTION_KEY = 'worker-key';
		process.env.MODEL_TRELLIS_URL = 'https://model-trellis.example.run.app';
		expect((await regen.getRegenProviderForMode('trellis')).name).toBe('gcp');
		expect((await regen.getRegenProviderForMode('reconstruct')).name).toBe('none');
	});

	it('keeps gcp out of the photo plan when the face pipeline has no URL', async () => {
		process.env.GCP_RECONSTRUCTION_KEY = 'worker-key';
		process.env.MODEL_TRELLIS_URL = 'https://model-trellis.example.run.app';
		process.env.HF_TOKEN = 'hf_test';
		const candidates = await regen.getRegenProviderCandidates();
		const lanes = planPhotoAvatarLanes(candidates, 'US').map((l) => l.lane);
		expect(lanes).toEqual(['huggingface']);
	});

	it('is not enumerated on the key alone, or on a URL alone', async () => {
		process.env.GCP_RECONSTRUCTION_KEY = 'worker-key';
		expect((await regen.getRegenProviderCandidates()).map((c) => c.name)).not.toContain('gcp');
		delete process.env.GCP_RECONSTRUCTION_KEY;
		process.env.MODEL_TRELLIS_URL = 'https://model-trellis.example.run.app';
		expect((await regen.getRegenProviderCandidates()).map((c) => c.name)).not.toContain('gcp');
	});

	it('still enumerates gcp for the face pipeline when its URL is set', async () => {
		process.env.GCP_RECONSTRUCTION_KEY = 'worker-key';
		process.env.GCP_RECONSTRUCTION_URL = 'https://avatar-reconstruction.example.run.app';
		const candidates = await regen.getRegenProviderCandidates();
		expect(planPhotoAvatarLanes(candidates, 'US').map((l) => l.lane)).toEqual(['gcp']);
	});
});

describe('GCP_WORKER_MODES', () => {
	it('lists every mode the adapter resolves a worker URL for', async () => {
		const { readFileSync } = await import('node:fs');
		const { GCP_WORKER_MODES } = await import('../api/_providers/gcp.js');
		const src = readFileSync(new URL('../api/_providers/gcp.js', import.meta.url), 'utf8');
		const start = src.indexOf('function serviceUrlEnvForMode(mode) {');
		const body = src.slice(start, src.indexOf('\n}\n', start));
		const cases = [...body.matchAll(/case '([a-z0-9_]+)':/g)].map((m) => m[1]);
		expect(cases.length).toBeGreaterThan(20);
		expect([...GCP_WORKER_MODES].sort()).toEqual([...new Set(cases)].sort());
	});
});
