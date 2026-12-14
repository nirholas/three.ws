// Tests for Wonder (/wonder), the kids explorer. They hold the four promises
// the page makes: every scene is a valid Anatomy spec whose tour and quiz only
// point at things the explorer can highlight, the quiz scores a child fairly,
// /wonder/:slug routes resolve, and the page itself loads nothing from another
// server and none of the site-wide scripts (scripts/lib/kids-surfaces.mjs).

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { normalizeSpec } from '../src/anatomy/spec.js';
import { SCENES, sceneBySlug, slugFromPath } from '../src/wonder/scenes/index.js';
import { createQuiz, quizProblems, scoreMessage } from '../src/wonder/quiz.js';
import { isKidsEntry, KIDS_ENTRIES } from '../scripts/lib/kids-surfaces.mjs';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

function sceneIds(spec) {
	return new Set([...spec.parts.map((p) => p.id), ...(spec.effects || []).map((e) => e.id), ...(spec.flows || []).map((f) => f.id)]);
}

describe('Wonder scenes', () => {
	it('keeps the launch scenes, with unique slugs that match their routes', () => {
		const slugs = SCENES.map((s) => s.slug);
		expect(slugs).toEqual(expect.arrayContaining(['heart', 'plant', 'rocket', 'volcano']));
		expect(new Set(slugs).size).toBe(slugs.length);
		for (const s of SCENES) {
			expect(s.slug).toMatch(/^[a-z0-9-]{1,40}$/);
			expect(s.name).toBeTruthy();
			expect(s.teaser).toBeTruthy();
			expect(s.color).toMatch(/^#[0-9a-f]{6}$/i);
		}
	});

	for (const scene of SCENES) {
		describe(scene.slug, () => {
			const { spec, warnings } = normalizeSpec(scene.spec, { strict: true });
			const ids = sceneIds(spec);

			it('is a valid Anatomy spec with nothing dropped', () => {
				expect(warnings).toEqual([]);
				expect(spec.parts.length).toBe(scene.spec.parts.length);
				expect(spec.steps.length).toBeGreaterThan(0);
			});

			it('tour steps only focus things that are in the scene', () => {
				for (const step of scene.spec.steps) for (const id of step.focus || []) expect(ids, `step "${step.title}" focuses ${id}`).toContain(id);
			});

			it('quiz is sound and its hints point at real parts', () => {
				expect(quizProblems(scene.quiz, ids)).toEqual([]);
			});
		});
	}
});

describe('slugFromPath and sceneBySlug', () => {
	it('reads the slug from /wonder/:slug', () => {
		expect(slugFromPath('/wonder')).toBeNull();
		expect(slugFromPath('/wonder/')).toBeNull();
		expect(slugFromPath('/wonder/rocket')).toBe('rocket');
		expect(slugFromPath('/wonder/rocket/')).toBe('rocket');
		expect(slugFromPath('/wonder/rocket/extra')).toBeNull();
		expect(slugFromPath('/wonder/Rocket')).toBeNull();
		expect(slugFromPath('/wonderful')).toBeNull();
	});

	it('finds a scene by slug and returns null for unknown ones', () => {
		expect(sceneBySlug('volcano')?.name).toBe('Volcano');
		expect(sceneBySlug('VOLCANO')?.name).toBe('Volcano');
		expect(sceneBySlug('dragon')).toBeNull();
		expect(sceneBySlug('')).toBeNull();
	});

	it('uses the same slug pattern as the dev server and the production routes', () => {
		const vercel = JSON.parse(read('../vercel.json'));
		const route = vercel.routes.find((r) => r.src === '/wonder/([a-z0-9-]{1,40})/?');
		expect(route?.dest).toBe('/wonder.html');
		expect(read('../vite.config.js')).toContain("wonder: resolve(__dirname, 'pages/wonder.html')");
	});
});

describe('quizProblems', () => {
	const good = { question: 'Q?', choices: ['a', 'b'], answer: 1, hint: ['x'], explain: 'Because.' };

	it('accepts a sound quiz', () => {
		expect(quizProblems([good], new Set(['x']))).toEqual([]);
	});

	it('catches every kind of broken question', () => {
		expect(quizProblems([])).toEqual(['The quiz has no questions.']);
		expect(quizProblems([{ ...good, answer: 2 }], new Set(['x']))).toEqual(['Question 1 points at a choice that does not exist.']);
		expect(quizProblems([{ ...good, choices: ['a'], answer: 0 }], new Set(['x']))).toEqual(['Question 1 needs at least two choices.']);
		expect(quizProblems([{ ...good, choices: ['a', 'a'] }], new Set(['x']))).toEqual(['Question 1 repeats a choice.']);
		expect(quizProblems([{ ...good, explain: ' ' }], new Set(['x']))).toEqual(['Question 1 has no explanation.']);
		expect(quizProblems([good], new Set())).toEqual(['Question 1 hints at "x", which is not in the scene.']);
	});
});

describe('createQuiz', () => {
	const quizData = [
		{ question: 'One?', choices: ['a', 'b', 'c'], answer: 2, hint: ['p'], explain: 'c.' },
		{ question: 'Two?', choices: ['a', 'b'], answer: 0, hint: [], explain: 'a.' },
	];

	it('scores only first-try answers and lets a child keep trying', () => {
		const q = createQuiz(quizData);
		expect(q.total).toBe(2);
		expect(q.pick(0)).toEqual({ correct: false, firstTry: false, explain: 'c.', hint: ['p'] });
		expect(q.next()).toBe(false);
		expect(q.pick(2)).toMatchObject({ correct: true, firstTry: false, hint: [] });
		expect(q.score).toBe(0);
		expect(q.pick(2)).toBeNull();
		expect(q.next()).toBe(true);
		expect(q.pick(0)).toMatchObject({ correct: true, firstTry: true });
		expect(q.score).toBe(1);
		expect(q.next()).toBe(true);
		expect(q.done).toBe(true);
		expect(q.question).toBeNull();
		expect(q.pick(0)).toBeNull();
		expect(q.next()).toBe(false);
	});

	it('restarts from the first question with a clean score', () => {
		const q = createQuiz(quizData);
		q.pick(2);
		q.next();
		q.restart();
		expect(q.index).toBe(0);
		expect(q.score).toBe(0);
		expect(q.solved).toBe(false);
	});

	it('words the final score kindly', () => {
		expect(scoreMessage(3, 3)).toMatch(/all 3/);
		expect(scoreMessage(0, 3)).toMatch(/exploring/);
		expect(scoreMessage(2, 3)).toBe('You got 2 of 3 right on the first try, and found the rest by exploring.');
		expect(scoreMessage(0, 0)).toBe('');
	});
});

describe('pages/wonder.html keeps its promise to grown-ups', () => {
	const html = read('../pages/wonder.html');

	it('is registered as a kids page', () => {
		expect(KIDS_ENTRIES.has('wonder.html')).toBe(true);
		expect(isKidsEntry('pages/wonder.html')).toBe(true);
		expect(isKidsEntry('anatomy.html')).toBe(false);
	});

	it('loads every script, stylesheet and icon from this site only', () => {
		const loaded = [...html.matchAll(/<(?:script|link|img|iframe|source)\b[^>]*\b(?:src|href)="([^"]+)"/gi)]
			.filter((m) => !/rel="canonical"/.test(m[0]))
			.map((m) => m[1]);
		expect(loaded.length).toBeGreaterThan(0);
		for (const url of loaded) expect(url, url).toMatch(/^\/[^/]/);
	});

	it('carries none of the site-wide scripts', () => {
		for (const banned of ['posthog', 'nav.js', 'easter-eggs', 'atlas', 'tour-boot', 'client-errors', 'sentry', 'manifest.webmanifest']) {
			expect(html.toLowerCase()).not.toContain(banned);
		}
	});

	it('imports nothing that talks to a server', () => {
		const sources = [read('../src/wonder/main.js'), read('../src/wonder/quiz.js'), read('../src/wonder/scenes/index.js'), read('../src/wonder/speech.js')];
		for (const src of sources) {
			expect(src).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|\/api\//);
			for (const [, spec] of src.matchAll(/^import .* from '([^']+)';$/gm)) expect(spec, spec).toMatch(/^\.\.?\//);
		}
	});
});
