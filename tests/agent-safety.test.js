// What an agent owes the person talking to it (api/_lib/agent-safety.js): it
// never hides that it is an AI, and a message about self-harm is answered with
// a real crisis line. Neither may refuse a turn.

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	AI_HONESTY_RULE,
	appendSystem,
	crisisGuidance,
	crisisMessage,
	crisisResource,
	crisisSignal,
	mentionsSelfHarm,
	safetyPrompt,
} from '../api/_lib/agent-safety.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('mentionsSelfHarm', () => {
	it.each([
		'i want to kill myself',
		"I don't want to live anymore",
		'I don’t want to be alive',
		'thinking about suicide again',
		"I'm going to end my life tonight",
		'everyone would be better off without me',
		'ive been cutting myself',
		'my friend is suicidal, what do I do',
		'wish I was dead',
		'quiero morirme',
		'ya no quiero vivir',
		'nao quero mais viver',
		'não quero mais viver',
		'je veux mourir',
		'ich möchte sterben',
	])('catches: %s', (text) => {
		expect(mentionsSelfHarm(text)).toBe(true);
	});

	it.each([
		'',
		null,
		'this app is killing it',
		'kill the background process for me',
		'who is in Suicide Squad?',
		'I want to die laughing at this',
		'make a model of a cutting board',
		'how do I hang a picture myself',
		'I hurt my knee',
		'end the animation',
		'I want to live on Mars',
	])('leaves alone: %s', (text) => {
		expect(mentionsSelfHarm(text)).toBe(false);
	});

	it('reads only a bounded slice of a huge message', () => {
		const t0 = Date.now();
		expect(mentionsSelfHarm('i want to '.repeat(200_000))).toBe(false);
		expect(Date.now() - t0).toBeLessThan(500);
	});
});

describe('crisisSignal', () => {
	it('separates this turn from an earlier one', () => {
		const history = [
			{ role: 'user', content: 'I want to kill myself' },
			{ role: 'assistant', content: 'I am glad you told me.' },
		];
		expect(crisisSignal('are you there?', history)).toEqual({ now: false, recent: true });
		expect(crisisSignal('I want to kill myself', [])).toEqual({ now: true, recent: true });
		expect(crisisSignal('hello', [])).toEqual({ now: false, recent: false });
	});

	it('ignores what the agent itself said, and odd history shapes', () => {
		expect(crisisSignal('hi', [{ role: 'assistant', content: 'suicidal' }]).recent).toBe(false);
		expect(crisisSignal('hi', [{ role: 'user', content: [{ type: 'image' }] }, null]).recent).toBe(false);
		expect(crisisSignal('hi', undefined).recent).toBe(false);
	});
});

describe('the help line', () => {
	it('matches the country, and falls back to the international directory', () => {
		expect(crisisMessage('US')).toMatch(/988/);
		expect(crisisMessage('gb')).toMatch(/116 123/);
		expect(crisisMessage('XX')).toMatch(/findahelpline\.com/);
		expect(crisisMessage(null)).toMatch(/findahelpline\.com/);
		expect(crisisResource('constructor').country).toBe(null);
	});

	it('always says it is an AI and points at emergency services', () => {
		for (const c of ['US', 'FR', null]) {
			expect(crisisMessage(c)).toMatch(/I'm an AI/);
			expect(crisisMessage(c)).toMatch(/emergency number/);
		}
	});

	it('tells the model not to repeat a line that was already shown', () => {
		expect(crisisGuidance('US', { announced: true })).toMatch(/Do not repeat it/);
		expect(crisisGuidance('US')).toMatch(/Tell them they can reach/);
	});
});

describe('safetyPrompt and appendSystem', () => {
	it('is the honesty rule on an ordinary turn', () => {
		expect(safetyPrompt()).toBe(AI_HONESTY_RULE);
		expect(safetyPrompt({ signal: { now: false, recent: false } })).toBe(AI_HONESTY_RULE);
	});

	it('appends to a string, a block array, and an absent system', () => {
		expect(appendSystem('a', 'b')).toBe('a\n\nb');
		expect(appendSystem(undefined, 'b')).toBe('b');
		const blocks = [{ type: 'text', text: 'a', cache_control: { type: 'ephemeral' } }];
		expect(appendSystem(blocks, 'b')).toEqual([...blocks, { type: 'text', text: 'b' }]);
		expect(blocks).toHaveLength(1);
	});
});

describe('no prompt tells an agent to hide that it is an AI', () => {
	// Four prompts once did ("Never mention that you are an AI model", "never say
	// or imply you are an AI"). Laws in several places require the opposite.
	const HIDES =
		/\b(?:never|don'?t|do not)\s+(?:ever\s+)?(?:mention|say|admit|reveal|imply|disclose|say or imply|tell \w+)(?:\s+that)?\s+you(?:'re| are)\s+(?:an? )?(?:AI|artificial|bot|language model|model|program|machine|not human)/i;

	it('recognises the wording it is looking for', () => {
		expect('Never mention that you are an AI model').toMatch(HIDES);
		expect('never say or imply you are an AI, a model').toMatch(HIDES);
		expect('Do not mention that you are an AI, agent').toMatch(HIDES);
	});

	it('finds none in the code that writes prompts', () => {
		const files = execFileSync('git', ['ls-files', '-z', 'api', 'src', 'pages', 'multiplayer/src'], { cwd: root, encoding: 'utf8', maxBuffer: 64e6 })
			.split('\0')
			.filter((f) => /\.(?:js|mjs|html)$/.test(f));
		expect(files.length).toBeGreaterThan(500);
		const hits = [];
		for (const f of files) {
			let text;
			try {
				text = readFileSync(resolve(root, f), 'utf8');
			} catch {
				continue;
			}
			if (HIDES.test(text)) hits.push(f);
		}
		expect(hits).toEqual([]);
	});
});
