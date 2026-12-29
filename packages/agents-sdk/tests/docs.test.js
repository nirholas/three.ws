// The README and the bundled skill must match the client: every method the skill
// lists exists, and the calls that can lead to on-chain spending are named.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ThreeAgents } from '../src/index.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const section = (doc, heading) => doc.split(`\n## ${heading}\n`)[1]?.split('\n## ')[0] ?? '';

const readme = read('../README.md');
const skill = read('../plugins/three-ws-agents/skills/three-ws-agents-sdk/SKILL.md');
const CAN_SPEND = ['createAutomation', 'sendMessage', 'createRun', 'updateRun', 'createAgent', 'startAgent'];

describe('skill', () => {
	it('lists only methods the client has', () => {
		const bullets = section(skill, 'Methods').split('\n').filter((l) => l.startsWith('- ')).join('\n');
		const names = [...bullets.matchAll(/`([a-z][A-Za-z]*)(?:\([^`]*\))?`/g)].map((m) => m[1]);
		expect(names.length).toBeGreaterThan(30);
		expect(names.filter((n) => typeof ThreeAgents.prototype[n] !== 'function')).toEqual([]);
	});

	it('promises no confirm gate in the client, which has none', () => {
		const manifests = ['../plugins/three-ws-agents/.claude-plugin/plugin.json', '../.claude-plugin/marketplace.json'];
		for (const doc of [skill, ...manifests.map(read)]) expect(doc).not.toMatch(/confirm gate|confirm-gated/);
		expect(skill).toContain('It has no confirmation step');
	});
});

describe('calls that can move funds', () => {
	it.each([['README', readme], ['skill', skill]])('the %s names each one', (_n, doc) => {
		const text = section(doc, 'Calls that can move funds');
		for (const m of CAN_SPEND) expect(text).toContain(`\`${m}`);
	});

	it.each([['README', readme], ['skill', skill]])('the %s says what each automation action needs', (_n, doc) => {
		const text = section(doc, 'Calls that can move funds').replace(/\s+/g, ' ');
		// No on-chain ceiling is documented for a prompt automation.
		expect(text).toMatch(/`agent_prompt`[^|]*may transact/);
		expect(text).toMatch(/`budgetCreditsUsd` \(model credits\), and no on-chain cap/);
		// What the server asks for.
		for (const s of ['`confirm: true`', '`wallet:write`', '`CreateAutomationParams` does not declare `confirm`']) {
			expect(text).toContain(s);
		}
	});

	it('the README does not say the client cannot move funds', () => {
		expect(readme).not.toMatch(/no method\s+that moves funds|No money-moving methods|Money stays out of the API/);
	});
});
