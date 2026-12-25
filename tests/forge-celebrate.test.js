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

	it('says a model that is only in this tab has to be downloaded to keep it', () => {
		mount();
		const card = finish({ feature: 'forge', model: { glbUrl: 'blob:https://three.ws/1', label: 'a mug' } });
		expect(card.textContent).toContain('Your first 3D creation');
		expect(card.textContent).toContain('Download it to keep it');
		expect(card.textContent).not.toContain('Saved on this device');
	});

	it('stays quiet when a visitor opens a model someone else made', () => {
		mount();
		const card = finish({ feature: 'forge', opened: true, model: { glbUrl: 'https://three.ws/cdn/b.glb', label: 'a chair' } });
		expect(card).toBeNull();
		// Their own first creation is still ahead of them.
		expect(localStorage.getItem('tws:first-forge-celebrated')).toBeNull();
		expect(finish({ feature: 'forge', model: { glbUrl: 'https://three.ws/cdn/c.glb', label: 'a mug' } })).not.toBeNull();
	});

	it('is only told about a model the Forge viewer actually showed', () => {
		// 2026-12-08: src/forge.js sent the done signal as soon as it set the
		// viewer's src, so a model whose file 404'd got confetti and this card
		// over "This model file is not there".
		const forge = fs.readFileSync(path.resolve(__dirname, '../src/forge.js'), 'utf8');
		const sends = [...forge.matchAll(/new CustomEvent\('tws:feature-done'/g)];
		expect(sends).toHaveLength(1);
		const before = forge.slice(Math.max(0, sends[0].index - 400), sends[0].index);
		expect(before).toMatch(/whenModelShown\(els\.viewer\)\.then\(\(shown\) => \{\s*if \(!shown\) return;/);
	});

	it('keeps the card wide enough to read on a phone', () => {
		mount();
		finish({ feature: 'forge', model: { glbUrl: 'https://three.ws/cdn/d.glb', label: 'a vase' } });
		const css = document.getElementById('twfc-styles').textContent;
		const card = css.match(/\.twfc-card\{[^}]*\}/)[0];
		expect(card).toContain('width:max-content');
		expect(card).toContain('max-width:min(440px,calc(100vw - 32px))');
	});
});
