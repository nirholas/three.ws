// @vitest-environment jsdom
// Regression (2026-12-18): /asset-studio loads nav.js (and so glossary.js) but
// not style.css, which held every #tws-tt-pop rule. Hovering the nav's Walk
// button created the shared popover with no position and no opacity, so
// "Walk Companion — Drop a 3D avatar onto the page…" sat as raw text across
// the studio toolbar and never left. ~190 pages skip style.css the same way.
// glossary.js now loads public/glossary.css itself; this boots it with ONLY
// that file and checks the popover is fixed, hidden until shown, and inert.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const glossarySrc = readFileSync(resolve(__dirname, '../public/glossary.js'), 'utf8');
const cssSrc = readFileSync(resolve(__dirname, '../public/glossary.css'), 'utf8');

const pop = () => document.getElementById('tws-tt-pop');
const cs = (el) => window.getComputedStyle(el);

beforeEach(() => {
	vi.useFakeTimers();
	document.body.innerHTML = '<header><button id="home-nav-walk">Walk</button></header>';
	window.eval(glossarySrc);
	// jsdom does not fetch <link> stylesheets; inline the file the link names.
	const style = document.createElement('style');
	style.textContent = cssSrc;
	document.head.appendChild(style);
});

afterEach(() => {
	vi.useRealTimers();
	document.head.innerHTML = '';
	document.body.innerHTML = '';
	delete window.twsGlossary;
	delete window.__twsGlossary;
});

describe('glossary tooltip without style.css', () => {
	it('links /glossary.css into <head> once the popover is first needed', () => {
		const btn = document.getElementById('home-nav-walk');
		window.twsGlossary.attachTip(btn, 'Drop a 3D avatar onto the page.', { label: 'Walk Companion', plain: true });
		btn.dispatchEvent(new Event('mouseenter'));
		btn.dispatchEvent(new Event('mouseenter'));
		const links = document.querySelectorAll('link#tws-tt-css');
		expect(links.length).toBe(1);
		expect(links[0].getAttribute('href')).toBe('/glossary.css');
		expect(document.head.firstChild).toBe(links[0]);
	});

	it('positions the popover fixed and hides it once the pointer leaves', () => {
		const btn = document.getElementById('home-nav-walk');
		window.twsGlossary.attachTip(btn, 'Drop a 3D avatar onto the page.', { label: 'Walk Companion', plain: true });
		btn.dispatchEvent(new Event('mouseenter'));
		expect(cs(pop()).position).toBe('fixed');
		expect(cs(pop()).opacity).toBe('1');
		expect(cs(pop()).pointerEvents).toBe('none');
		btn.dispatchEvent(new Event('mouseleave'));
		vi.advanceTimersByTime(200);
		expect(cs(pop()).opacity).toBe('0');
	});
});
