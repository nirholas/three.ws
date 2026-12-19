// @vitest-environment jsdom
// The owner's "Review this model" panel (src/model-review.js): the skeleton
// while the review runs, issues pinned to their views with severity, a button
// per fix that posts that one fix, "Apply safe fixes" posting the loop, and the
// sign-in and unavailable states. /api/3d/critique answers at the fetch
// boundary with bodies in the route's documented shape (api/3d/critique.js).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountModelReview } from '../src/model-review.js';

const VIEWS = ['front', 'three-quarter', 'side', 'back', 'top', 'bottom'];
const GLB = 'https://three.ws/cdn/forge/anon/guitar.glb';
const views = (issues = []) =>
	VIEWS.map((view) => ({ view, image_url: `https://three.ws/cdn/forge/refs/${view}.png`, issue_ids: issues.filter((i) => i.view === view).map((i) => i.id) }));
const ISSUES = [
	{ id: 'neck', view: 'side', region: 'neck joint', problem: 'The neck floats off the body.', severity: 3, evidence: 'A gap of background between neck and body.', fix: { tool: 'refine_model', args: { instruction: 'join the neck to the body' }, why: 'shape', safe: true, label: 'Refine: join the neck to the body' } },
	{ id: 'back', view: 'back', region: 'back panel', problem: 'The back is untextured grey.', severity: 2, evidence: 'Flat grey in the back view.', fix: { tool: 'forge_free', args: { prompt: 'a wooden acoustic guitar' }, why: 'texture', safe: false, label: 'Generate again: a wooden acoustic guitar' } },
];
const REVIEW = { model_url: GLB, viewer_url: 'https://three.ws/viewer?src=x', critic: 'platform-vision', critic_model: 'nvidia/nemotron-3.5-super-vl:free', verdict: 'fixable', summary: 'The neck floats and the back is bare.', issues: ISSUES, dropped_fixes: 0, views: views(ISSUES) };

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let host;
let calls;

function flush() {
	return new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
	document.body.innerHTML = '<section id="mp-review" hidden></section>';
	host = document.getElementById('mp-review');
	calls = [];
	globalThis.CSS = globalThis.CSS || { escape: (s) => String(s) };
	Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
	vi.restoreAllMocks();
});

function answer(...bodies) {
	globalThis.fetch = vi.fn(async (url, init) => {
		calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
		const next = bodies.shift();
		return typeof next === 'function' ? next() : next;
	});
}

describe('Review this model panel', () => {
	it('shows a skeleton grid while reviewing, then the frames with each issue pinned to its view', async () => {
		let release;
		answer(() => new Promise((r) => (release = () => r(reply(200, REVIEW)))));
		mountModelReview(host, { glbUrl: GLB, prompt: 'an acoustic guitar' });
		expect(host.hidden).toBe(false);
		host.querySelector('[data-start]').click();
		expect(host.querySelectorAll('.mr-frame-skel')).toHaveLength(6);
		release();
		await flush();
		await flush();
		expect(calls[0]).toMatchObject({ url: '/api/3d/critique', body: { glb_url: GLB, prompt: 'an acoustic guitar' } });
		expect(host.querySelectorAll('.mr-frame img')).toHaveLength(6);
		expect(host.querySelector('.mr-frame[data-view="side"] .mr-count.mr-sev-3').textContent).toBe('1');
		expect(host.querySelector('.mr-frame[data-view="front"] .mr-ok')).not.toBeNull();
		const items = [...host.querySelectorAll('.mr-issue')];
		expect(items.map((li) => li.dataset.issue)).toEqual(['neck', 'back']);
		expect(items[0].textContent).toMatch(/Breaks the model/);
		expect(items[0].textContent).toMatch(/Side · neck joint/);
		expect(host.textContent).toMatch(/Reviewed by the platform vision chain/);
	});

	it('selecting an issue outlines its view', async () => {
		answer(reply(200, REVIEW));
		mountModelReview(host, { glbUrl: GLB });
		host.querySelector('[data-start]').click();
		await flush();
		await flush();
		host.querySelector('[data-focus="back"]').click();
		expect(host.querySelector('.mr-frame[data-view="back"]').classList.contains('is-focus')).toBe(true);
		expect(host.querySelector('.mr-frame[data-view="side"]').classList.contains('is-focus')).toBe(false);
	});

	it('each fix button posts that one fix and links the new version', async () => {
		answer(reply(200, REVIEW), reply(200, { model_url: GLB, fix: { tool: 'refine_model', status: 'done', glb_url: 'https://three.ws/cdn/forge/v2.glb', viewer_url: 'https://three.ws/viewer?src=v2' } }));
		mountModelReview(host, { glbUrl: GLB, prompt: 'an acoustic guitar' });
		host.querySelector('[data-start]').click();
		await flush();
		await flush();
		const btn = host.querySelector('[data-fix="neck"]');
		expect(btn.textContent.trim()).toBe('Refine: join the neck to the body');
		btn.click();
		await flush();
		await flush();
		expect(calls[1].body).toEqual({ glb_url: GLB, prompt: 'an acoustic guitar', fix: { tool: 'refine_model', args: { instruction: 'join the neck to the body' } } });
		const done = host.querySelector('[data-issue="neck"] .mr-fix-done');
		expect(done.querySelector('a').getAttribute('href')).toBe('https://three.ws/viewer?src=v2');
		expect(done.querySelector('[data-review-url]').dataset.reviewUrl).toBe('https://three.ws/cdn/forge/v2.glb');
		expect(host.querySelector('[data-issue="back"] .mr-fix-tool').textContent).toMatch(/never run automatically/);
	});

	it('Apply safe fixes posts the loop and shows its rounds and best version', async () => {
		const apply = {
			mode: 'safe',
			stopped: 'clean',
			rounds: [{ round: 1, applied: [{ label: 'Refine: join the neck to the body', status: 'done', glb_url: 'https://three.ws/cdn/forge/v2.glb' }], model_url: 'https://three.ws/cdn/forge/v2.glb', version: 1, viewer_url: 'https://three.ws/viewer?src=v2', critique: { verdict: 'clean', issues: [] } }],
			best_glb_url: 'https://three.ws/cdn/forge/v2.glb',
			best_viewer_url: 'https://three.ws/viewer?src=v2',
			proposed: [{ issue_id: 'back', fix: ISSUES[1].fix }],
		};
		answer(reply(200, REVIEW), reply(200, { ...REVIEW, apply }));
		mountModelReview(host, { glbUrl: GLB });
		host.querySelector('[data-start]').click();
		await flush();
		await flush();
		host.querySelector('[data-apply]').click();
		expect(host.querySelector('.mr-loop').textContent).toMatch(/Applying safe fixes/);
		await flush();
		await flush();
		expect(calls[1].body).toEqual({ glb_url: GLB, apply: 'safe', max_rounds: 2 });
		const loop = host.querySelector('.mr-loop');
		expect(loop.textContent).toMatch(/The review came back clean/);
		expect(loop.textContent).toMatch(/Round 1: Refine: join the neck to the body: done → Looks right from every side, 0 issue\(s\) left/);
		expect(loop.textContent).toMatch(/Not run automatically: Generate again: a wooden acoustic guitar/);
		expect(loop.querySelector('a.mp-action--primary').getAttribute('href')).toBe('https://three.ws/viewer?src=v2');
	});

	it('asks a signed-out owner to sign in', async () => {
		answer(reply(401, { error: 'sign_in_required' }));
		mountModelReview(host, { glbUrl: GLB });
		host.querySelector('[data-start]').click();
		await flush();
		await flush();
		expect(host.querySelector('[role="alert"]').textContent).toMatch(/Sign in to review this model/);
		expect(host.querySelector('a[href^="/login?next="]')).not.toBeNull();
	});

	it('shows the frames and the reason when no critic could answer, without marking views OK', async () => {
		answer(reply(200, { ...REVIEW, critic: 'unavailable', critic_model: null, verdict: null, summary: '', issues: [], views: views(), message: 'No vision critic could review this model right now (kilo vision 503: content safety screening is temporarily unavailable).' }));
		mountModelReview(host, { glbUrl: GLB });
		host.querySelector('[data-start]').click();
		await flush();
		await flush();
		expect(host.querySelector('.mr-unavailable').textContent).toMatch(/content safety screening/);
		expect(host.querySelectorAll('.mr-frame img')).toHaveLength(6);
		expect(host.querySelector('.mr-ok')).toBeNull();
		expect(host.querySelector('[data-apply]')).toBeNull();
	});
});
