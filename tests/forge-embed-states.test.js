// The Forge embed (pages/forge-embed.html, served at /forge/embed with
// frame-ancestors *) lives inside other people's pages. When its model file
// could not be read it used to show the same "This embed is missing its model
// URL" copy as an embed with no src at all, which sends the site owner hunting
// for a parameter that is there. These tests run the page's own inline script
// in jsdom and drive the two failure states apart.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const HTML = readFileSync('pages/forge-embed.html', 'utf8')
	// External scripts (model-viewer, i18n) are not part of what is under test.
	.replace(/<script[^>]*\ssrc=[^>]*><\/script>/g, '')
	.replace(/<script\s+type="module"[\s\S]*?<\/script>/g, '');

function open(query) {
	const dom = new JSDOM(HTML, {
		url: `https://three.ws/forge/embed${query}`,
		runScripts: 'dangerously',
	});
	const { document } = dom.window;
	return { dom, document };
}

describe('Forge embed failure states', () => {
	it('an embed with no model URL says so', () => {
		const { document } = open('');
		expect(document.body.dataset.state).toBe('error');
		const msg = document.querySelector('.msg-missing');
		expect(msg.querySelector('h1').textContent).toBe('No model to show');
		expect(msg.textContent).toMatch(/missing its model URL/);
	});

	it('a model file that will not load gets its own message and a retry, not the missing-URL copy', () => {
		const { dom, document } = open(
			'?src=https%3A%2F%2Fthree.ws%2Fcdn%2Fgone.glb&title=Brass+compass',
		);
		const mv = document.getElementById('mv');
		expect(document.body.dataset.state).toBe('ok');
		mv.dispatchEvent(new dom.window.CustomEvent('error', { detail: { type: 'loadfailure' } }));
		expect(document.body.dataset.state).toBe('load-error');
		const msg = document.querySelector('.msg-load');
		expect(msg.querySelector('h1').textContent).toBe("This model didn't load");
		expect(msg.textContent).not.toMatch(/missing its model URL/);
		const make = msg.querySelector('a');
		expect(make.getAttribute('href')).toBe('https://three.ws/forge?prompt=Brass%20compass');
		expect(make.getAttribute('target')).toBe('_blank');

		const retry = msg.querySelector('button');
		retry.click();
		expect(document.body.dataset.state).toBe('ok');
		expect(mv.getAttribute('src')).toBe('https://three.ws/cdn/gone.glb');
	});

	it('only the message for the current failure is shown', () => {
		const css = HTML.match(/<style>([\s\S]*?)<\/style>/)[1];
		expect(css).toMatch(
			/body\[data-state='error'\] \.msg-missing,\s*body\[data-state='load-error'\] \.msg-load \{\s*display: flex/,
		);
		expect(css).toMatch(/body\[data-state='load-error'\] #stage/);
		// One heading answers `.msg h1`, so the missing-URL copy is never doubled.
		const { document } = open('');
		expect(document.querySelectorAll('.msg h1')).toHaveLength(1);
	});
});

// The embed sits inside someone else's page, so the site-wide language picker
// that /i18n.js floats onto every page would cover the corner of their model
// (seen rendering the snippet in a blank page, 2026-12-08). The other embeds
// (avatar-embed, walk-embed) already opt out the same way.
describe('Forge embed chrome', () => {
	it('opts out of the floating language picker', () => {
		const { document } = open('?src=https%3A%2F%2Fthree.ws%2Fcdn%2Fm.glb');
		expect(document.body.hasAttribute('data-no-lang-switcher')).toBe(true);
		expect(readFileSync('src/i18n.js', 'utf8')).toContain(
			"if (document.body.hasAttribute('data-no-lang-switcher')) return;",
		);
	});
});
