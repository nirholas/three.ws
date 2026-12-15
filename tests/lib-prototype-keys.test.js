// Request strings that name an Object.prototype member ("constructor",
// "toString", "__proto__", ...) must not pass a lookup into a plain-object
// table in api/_lib. A truthiness check on TABLE[key] lets them through, and
// the inherited function then stands in for the real entry.
// Handler-level dispatchers: tests/dispatch-prototype-keys.test.js.

import { describe, it, expect } from 'vitest';
import { normalizeAnomalyConfig, sensitivityPreset, SENSITIVITY_PRESETS, isSensitivityKey } from '../api/_lib/wallet-anomaly.js';
import { resolveTier, TIERS, DEFAULT_TIER } from '../api/_lib/forge-tiers.js';
import { catalogEntry } from '../api/_lib/pricing/catalog.js';

const INHERITED = ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__', 'isPrototypeOf'];

describe('wallet anomaly sensitivity', () => {
	it.each(INHERITED)('%s is not a sensitivity, so the stored config falls back to balanced', (key) => {
		expect(isSensitivityKey(key)).toBe(false);
		expect(normalizeAnomalyConfig({ enabled: true, sensitivity: key }).sensitivity).toBe('balanced');
		// The guard freezes on score >= preset.threshold; an inherited preset had none.
		expect(typeof sensitivityPreset(key).threshold).toBe('number');
	});

	it('keeps the real presets', () => {
		for (const key of Object.keys(SENSITIVITY_PRESETS)) {
			expect(isSensitivityKey(key)).toBe(true);
			expect(normalizeAnomalyConfig({ sensitivity: key }).sensitivity).toBe(key);
		}
	});

	it('the guard API validates with the same helper', async () => {
		const { readFileSync } = await import('node:fs');
		const src = readFileSync(new URL('../api/agents/solana-guard.js', import.meta.url), 'utf8');
		expect(src).not.toMatch(/!SENSITIVITY_PRESETS\[body\.sensitivity\]/);
		expect(src).toMatch(/isSensitivityKey\(body\.sensitivity\)/);
	});
});

describe('forge tier and paid-action catalog', () => {
	it.each(INHERITED)('resolveTier(%s) falls back to the default tier with a real price', (key) => {
		expect(resolveTier(key)).toBe(TIERS[DEFAULT_TIER]);
	});

	it.each(INHERITED)('catalogEntry(%s) is an unknown action', (key) => {
		expect(() => catalogEntry(key)).toThrow(/unknown paid action/);
	});
});
