// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// public/forge-celebrate.js: the once-per-device "Your first 3D creation" card.
// It must greet someone who just forged a model, never someone who opened a
// model another person made (a share link or a gallery card), and a person who
// only looked at a model has not had their first creation yet.

const SRC = fs.readFileSync(path.resolve(__dirname, '../public/forge-celebrate.js'), 'utf8');

function mount() {
	delete window.__twsForgeCelebrate;
	// Reduced motion: the card still shows, without the canvas confetti jsdom
	// cannot draw.
	window.matchMedia = (q) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} });
	new Function(SRC)();
}

function finish(detail) {
	document.dispatchEvent(new CustomEvent('tws:feature-done', { detail }));
	vi.advanceTimersByTime(1000);
	return document.querySelector('.twfc-card');
}

describe('forge-celebrate', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		localStorage.clear();
		document.body.innerHTML = '';
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('greets a fresh first creation once', () => {
		mount();
		const card = finish({ feature: 'forge', model: { glbUrl: 'https://three.ws/cdn/a.glb', label: 'a lamp' } });
		expect(card).not.toBeNull();
		expect(card.textContent).toContain('Your first 3D creation');
		expect(localStorage.getItem('tws:first-forge-celebrated')).toBe('1');
	});

	it('stays quiet when a visitor opens a model someone else made', () => {
		mount();
		const card = finish({ feature: 'forge', opened: true, model: { glbUrl: 'https://three.ws/cdn/b.glb', label: 'a chair' } });
		expect(card).toBeNull();
		// Their own first creation is still ahead of them.
		expect(localStorage.getItem('tws:first-forge-celebrated')).toBeNull();
		expect(finish({ feature: 'forge', model: { glbUrl: 'https://three.ws/cdn/c.glb', label: 'a mug' } })).not.toBeNull();
	});
});
