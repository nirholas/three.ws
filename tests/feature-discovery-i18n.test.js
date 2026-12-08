// @vitest-environment jsdom
//
// public/feature-discovery.js badges an in-page link to a feature the nav marks
// "New". On 2026-12-08, /forge?lang=ar showed its two hero links ("Chain steps
// in Workflows", "Scene kit from one idea") in English while every other line of
// the header read in Arabic, and the same happened in every language.
//
// The badge was appended inside the link, and the link itself carries
// data-i18n. The i18n runtime remembers the text an annotated element first
// showed, and treats any later change as a page script owning the value (so a
// live counter is never overwritten with its translated placeholder). The badge
// changed the link's text to "Chain steps in WorkflowsNew", so the runtime
// stood back and the catalog pass never translated the link. The badge itself
// was a bare English "New" in every language.
//
// These tests run the real module against the real runtime: the annotated text
// must still translate after the badge lands, and the badge must speak the
// reader's language through the nav pill's own key.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import { applyCatalog, primeOwnership } from '../src/i18n.js';

const ROOT = resolve(import.meta.dirname, '..');
const SOURCE = readFileSync(resolve(ROOT, 'public/feature-discovery.js'), 'utf8');
const AR = JSON.parse(readFileSync(resolve(ROOT, 'public/locales/ar.json'), 'utf8'));
const EN = JSON.parse(readFileSync(resolve(ROOT, 'public/locales/en.json'), 'utf8'));

// The lookup the runtime hands applyCatalog: "ns.key" in, string out, and a
// total miss echoes the key back.
const lookup = (locale) => (key) => {
	const [ns, ...rest] = key.split('.');
	const hit = locale[ns]?.[rest.join('.')];
	return hit === undefined ? key : hit;
};

// The nav marks a route "New" with a pill carrying the nav's own key for that
// word, exactly as public/nav.js renders it.
const NEW_KEY = Object.entries(EN.nav).find(([, v]) => v === 'New')?.[0];

function mount() {
	document.body.innerHTML = `
		<div id="nav-container">
			<a href="/forge/workflows"><span>Forge Workflows</span> <span class="nav-pill-sm nav-pill-live" data-i18n="nav.${NEW_KEY}">New</span></a>
		</div>
		<main>
			<a class="forge-head-link" href="/forge/workflows" data-i18n="forge.chain_steps_in_workflows">Chain steps in Workflows</a>
			<a class="forge-head-link" href="/lab/trellis2" data-i18n="forge.trellis2_lab">TRELLIS.2 Lab</a>
		</main>`;
	// The runtime notes what every annotated element first showed before the
	// catalog fetch, the way src/i18n.js boots.
	primeOwnership(document);
	// The module is a plain IIFE served from public/: evaluate it as the browser does.
	new Function(SOURCE)();
}

describe('feature discovery badges leave a link translatable', () => {
	beforeEach(() => {
		// The module mounts once per window; each test is a fresh page load.
		delete window.__twsDiscovery;
		localStorage.clear();
		sessionStorage.clear();
	});

	it('the nav pill key the test relies on exists', () => {
		expect(NEW_KEY).toBeTruthy();
		expect(AR.nav[NEW_KEY]).toBeTruthy();
	});

	it('still translates a badged link when the catalog lands after the badge', () => {
		mount();
		const link = document.querySelector('a.forge-head-link[href="/forge/workflows"]');
		expect(link.querySelector('.tws-disc-new')).not.toBeNull();

		applyCatalog(document, lookup(AR));

		expect(link.textContent).toContain(AR.forge.chain_steps_in_workflows);
		expect(link.textContent).not.toContain('Chain steps in Workflows');
		// The badge survives the translation pass.
		expect(link.querySelector('.tws-disc-new')).not.toBeNull();
	});

	it('writes the badge in the reader language through the nav pill key', () => {
		mount();
		const badge = document.querySelector('a.forge-head-link .tws-disc-new');
		expect(badge.getAttribute('data-i18n')).toBe(`nav.${NEW_KEY}`);

		applyCatalog(document, lookup(AR));

		expect(badge.textContent).toBe(AR.nav[NEW_KEY]);
	});

	it('leaves a link that is not new exactly as it was', () => {
		mount();
		const lab = document.querySelector('a.forge-head-link[href="/lab/trellis2"]');
		expect(lab.querySelector('.tws-disc-new')).toBeNull();
		expect(lab.getAttribute('data-i18n')).toBe('forge.trellis2_lab');
		applyCatalog(document, lookup(AR));
		expect(lab.textContent).toBe(AR.forge.trellis2_lab);
	});
});
