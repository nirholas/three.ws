// @vitest-environment jsdom
// The `skills` attribute feeds only the agent built from a bare `body` model.
// An agent loaded from a manifest gets its skills from that manifest.

import { describe, it, expect, vi } from 'vitest';

const manifestSkills = [{ uri: 'https://skills.example.com/from-manifest/' }];
vi.mock('../src/manifest.js', async (original) => ({
	...(await original()),
	loadManifest: vi.fn(async () => ({ name: 'Test', skills: manifestSkills })),
}));
vi.mock('../src/agent-resolver.js', async (original) => ({
	...(await original()),
	resolveAgentById: vi.fn(async () => ({ name: 'Test', skills: manifestSkills })),
}));

const { Agent3DElement } = await import('../src/element.js');

const SKILL = 'https://skills.example.com/from-attribute/';

async function skillsFor(attrs) {
	const el = document.createElement('agent-3d');
	for (const [name, value] of Object.entries({ skills: SKILL, ...attrs })) el.setAttribute(name, value);
	return (await Agent3DElement.prototype._resolveManifest.call(el)).skills;
}

describe('<agent-3d skills>', () => {
	it('is read with body', async () => {
		expect(await skillsFor({ body: 'https://example.com/a.glb' })).toEqual([{ uri: SKILL }]);
	});

	it.each([
		['src', 'https://example.com/manifest.json'],
		['manifest', 'https://example.com/manifest.json'],
		['agent-id', '3f0c1a52-6f0e-4a55-9a53-0d1f5b0a7c11'],
	])('is ignored with %s', async (attr, value) => {
		expect(await skillsFor({ [attr]: value })).toEqual(manifestSkills);
	});
});
