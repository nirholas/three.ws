// Contract C5 (prompts/finish/_context/insta360-00-CONTEXT.md): every Insta360
// worker URL is declared in api/_lib/env.js, so configuration tooling that reads
// env.js sees each lane. The 2026-12-08 contract audit (work order 347) found
// GCP_PANODEPTH_URL read straight from process.env in api/pano-scene.js only.
import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../api/_lib/env.js';

const NAMES = ['GCP_PANO2SPLAT_URL', 'GCP_PANODEPTH_URL'];
const prior = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));

afterEach(() => {
	for (const n of NAMES) {
		if (prior[n] === undefined) delete process.env[n];
		else process.env[n] = prior[n];
	}
});

describe('Insta360 worker URLs in api/_lib/env.js', () => {
	it.each(NAMES)('%s is a declared getter', (name) => {
		expect(Object.getOwnPropertyDescriptor(env, name)?.get, `${name} missing from env.js`).toBeTypeOf('function');
	});

	it('GCP_PANODEPTH_URL reads the live value without a trailing slash', () => {
		process.env.GCP_PANODEPTH_URL = 'https://model-panodepth-x.a.run.app/';
		expect(env.GCP_PANODEPTH_URL).toBe('https://model-panodepth-x.a.run.app');
		delete process.env.GCP_PANODEPTH_URL;
		expect(env.GCP_PANODEPTH_URL).toBeFalsy();
	});
});
