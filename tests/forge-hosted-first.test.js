import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { freeLaneCandidates } from '../api/_lib/forge-tiers.js';

// FORGE_HOSTED_FIRST puts the free hosted NVIDIA TRELLIS lane ahead of our own
// GPU workers for text prompts, so a text generation costs no GPU time. Photo
// submissions are untouched: the hosted lane is text-only and is filtered out
// for them, so they keep our own workers.
const KEYS = ['FORGE_HOSTED_FIRST', 'FORGE_SELFHOST_PRIMARY', 'NVIDIA_API_KEY', 'MODEL_TRELLIS_URL', 'MODEL_TRELLIS2_URL', 'MODEL_MODLY_URL', 'GCP_HUNYUAN3D_URL', 'GCP_RECONSTRUCTION_KEY', 'HF_TOKEN'];
const saved = {};

beforeEach(() => {
	for (const k of KEYS) saved[k] = process.env[k];
	process.env.NVIDIA_API_KEY = 'nvapi-test';
	process.env.MODEL_TRELLIS_URL = 'https://model-trellis.example';
	process.env.GCP_HUNYUAN3D_URL = 'https://model-hunyuan3d.example';
	process.env.HF_TOKEN = 'hf_test';
	process.env.GCP_RECONSTRUCTION_KEY = 'reconstruction-test';
	delete process.env.MODEL_TRELLIS2_URL;
	delete process.env.MODEL_MODLY_URL;
	process.env.FORGE_SELFHOST_PRIMARY = '1';
});

afterEach(() => {
	for (const k of KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
});

describe('FORGE_HOSTED_FIRST', () => {
	it('serves text prompts from the hosted NVIDIA lane first', () => {
		process.env.FORGE_HOSTED_FIRST = '1';
		for (const tier of ['draft', 'standard', 'high']) {
			expect(freeLaneCandidates('image', tier, false)[0]).toBe('nvidia');
		}
	});

	it('keeps our own workers behind it as fallthrough', () => {
		process.env.FORGE_HOSTED_FIRST = '1';
		const lanes = freeLaneCandidates('image', 'standard', false);
		expect(lanes).toContain('trellis_selfhost');
		expect(lanes.indexOf('trellis_selfhost')).toBeGreaterThan(0);
	});

	it('leaves photo submissions on our own workers', () => {
		process.env.FORGE_HOSTED_FIRST = '1';
		const lanes = freeLaneCandidates('image', 'standard', true);
		expect(lanes).not.toContain('nvidia');
		expect(lanes[0]).toBe('trellis_selfhost');
	});

	it('changes nothing when unset', () => {
		delete process.env.FORGE_HOSTED_FIRST;
		expect(freeLaneCandidates('image', 'standard', false)[0]).toBe('trellis_selfhost');
	});
});
