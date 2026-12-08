// The agent-design copilot (api/agents/suggest-spec.js) may only suggest a
// starter body the create-agent wizard can actually select (STARTERS in
// src/create-agent.js). The wizard swapped its finance body to `max`, the
// server kept offering `cz`, and every finance-persona suggestion silently fell
// back to the default Vern body at the wizard's STARTERS.find(...) lookup.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STARTER_SET } from '../api/agents/suggest-spec.js';

function wizardStarterIds() {
	const src = readFileSync(join(import.meta.dirname, '..', 'src', 'create-agent.js'), 'utf8');
	const block = src.match(/const STARTERS = \[([\s\S]*?)\];/);
	if (!block) throw new Error('STARTERS not found in src/create-agent.js');
	return [...block[1].matchAll(/\bid:\s*'([^']+)'/g)].map((m) => m[1]);
}

describe('suggest-spec starter bodies', () => {
	it('offers exactly the starter ids the wizard can select', () => {
		const wizard = wizardStarterIds();
		expect(wizard.length).toBeGreaterThan(0);
		expect([...STARTER_SET].sort()).toEqual([...wizard].sort());
	});
});
