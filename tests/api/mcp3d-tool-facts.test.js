// Every 3D studio tool description on /api/mcp-3d says what the call costs and
// how long it takes, and the price it states is the price the x402 challenge
// charges (pricing.js), so the two can never drift apart.

import { describe, it, expect, beforeAll } from 'vitest';

process.env.JWT_SECRET ||= 'x'.repeat(40);

let toolDefs;
let studioX402Amount;
let priceUsdcForTier;
let TOOL_TIMING;

beforeAll(async () => {
	({ toolDefs } = await import('../../api/_mcp3d/tools/studio.js'));
	({ studioX402Amount } = await import('../../api/_mcp3d/pricing.js'));
	({ priceUsdcForTier } = await import('../../api/_lib/forge-tiers.js'));
	({ TOOL_TIMING } = await import('../../api/_mcp3d/tool-facts.js'));
});

const dollars = (atomic) => `$${(Number(atomic) / 1e6).toFixed(2)}`;

describe('3D studio tool descriptions state cost and time', () => {
	it('every studio tool has a timing sentence', () => {
		for (const t of toolDefs) expect(TOOL_TIMING[t.name], t.name).toBeTruthy();
	});

	it('each description ends with the x402 price it is charged, or says it is free', () => {
		for (const t of toolDefs) {
			const atomic = studioX402Amount(t.name, {});
			if (atomic) expect(t.description, t.name).toContain(`Cost: ${dollars(atomic)} per call over x402`);
			else expect(t.description, t.name).toContain('Cost: free.');
		}
	});

	it('the tier-priced tools name every tier price', () => {
		for (const name of ['text_to_3d', 'image_to_3d']) {
			const d = toolDefs.find((t) => t.name === name).description;
			for (const tier of ['draft', 'standard', 'high']) {
				expect(d).toContain(`$${Number(priceUsdcForTier(tier)).toFixed(2)}`);
			}
		}
	});

	it('every job tool promises a job_id inside the call budget and points at generation_status', () => {
		const jobTools = toolDefs.filter((t) => /job_id/.test(TOOL_TIMING[t.name]) && t.name !== 'generation_status');
		expect(jobTools.length).toBe(11);
		for (const t of jobTools) {
			expect(t.description, t.name).toMatch(/Returns a job_id within 40 s;/);
			expect(t.description, t.name).toMatch(/Poll generation_status with it\.$/);
		}
	});

	it('appends the facts once and writes no dash glyphs', () => {
		for (const t of toolDefs) {
			expect(t.description.split('Cost: ').length, t.name).toBe(2);
			expect(t.description.slice(t.description.indexOf('Cost: ')), t.name).not.toMatch(/[\u2013\u2014]/);
		}
	});
});
