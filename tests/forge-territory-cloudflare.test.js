// After the move off Google Cloud on 2026-12-12 nothing set the load balancer's geo
// headers, so every visitor had an unknown country and the licence gate closed the
// Hugging Face lane to all of them: the one engine still making models.

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { laneAllowedInTerritory, requestTerritory } from '../api/_lib/forge-territory.js';

const from = (headers) => requestTerritory({ headers });

beforeEach(() => vi.stubEnv('EDGE_PROOF_SECRET', ''));
afterEach(() => vi.unstubAllEnvs());

describe('territory behind a Cloudflare tunnel (GEO_EDGE=cloudflare)', () => {
	beforeEach(() => vi.stubEnv('GEO_EDGE', 'cloudflare'));

	it('reads the country Cloudflare sets', () => {
		expect(from({ 'cf-ipcountry': 'US' })).toBe('US');
		expect(laneAllowedInTerritory('huggingface', 'US')).toBe(true);
	});

	it.each(['DE', 'GB', 'KR'])('keeps the licensed-out region %s closed', (country) => {
		expect(laneAllowedInTerritory('huggingface', from({ 'cf-ipcountry': country }))).toBe(false);
	});

	it('stays unknown, so closed, for Tor, an unlocated address or no header', () => {
		for (const headers of [{ 'cf-ipcountry': 'T1' }, { 'cf-ipcountry': 'XX' }, {}]) {
			expect(from(headers)).toBeNull();
		}
		expect(laneAllowedInTerritory('huggingface', null)).toBe(false);
	});

	it('ignores the old load balancer headers, which Cloudflare passes through from anyone', () => {
		expect(from({ 'x-client-region': 'US', 'x-client-geo-location': 'US,California' })).toBeNull();
		expect(from({ 'x-client-region': 'US', 'cf-ipcountry': 'DE' })).toBe('DE');
	});
});

describe('territory anywhere else', () => {
	it('still ignores cf-ipcountry, which a client could have sent', () => {
		vi.stubEnv('GEO_EDGE', '');
		expect(from({ 'cf-ipcountry': 'US' })).toBeNull();
		expect(from({ 'x-client-region': 'US' })).toBe('US');
	});

	it('is switched on by the script that only ever runs behind the tunnel', () => {
		const up = readFileSync('deploy/oracle/up.sh', 'utf8');
		expect(up).toContain('-e GEO_EDGE=cloudflare');
		expect(up).toContain('-p 127.0.0.1:18080:8080');
	});
});
