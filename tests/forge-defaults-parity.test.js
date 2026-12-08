// A Forge page's starting options are the options the API uses when a request
// leaves them out, on every page that offers them: /forge, Forge Studio and the
// home widget. A page that starts somewhere else either builds a request the
// API serves differently from what the page shows, or one the API refuses.
//
// Measured 2026-12-07: all three pages started at Standard and 1:1, but each
// held its own copy of those literals, and Forge Studio started on the platform
// Replicate engine (backend "trellis"), which production does not configure,
// and sent Draft or High to engines that ignore the tier, which the API answers
// with a 400 naming the tier (api/_lib/forge-options.js controlCombinationErrors).
// The server side of the aspect default is pinned on the wire in
// tests/forge-controls-matrix.test.js.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { PAGE_DEFAULT_TIER, PAGE_DEFAULT_ASPECT, PAGE_DEFAULT_ENGINE } from '../src/forge-control-state.js';
import { DEFAULT_TIER, DEFAULT_PATH } from '../api/_lib/forge-tiers.js';
import { DEFAULT_ASPECT_RATIO } from '../api/_lib/forge-controls.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');

function fnBody(src, name) {
	const start = src.search(new RegExp(`(async )?function ${name}\\(`));
	if (start < 0) throw new Error(`${name} not found`);
	const m = src.slice(start).match(/\)\s*\{\s*\n/);
	const open = start + m.index + m[0].indexOf('{');
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		if (src[i] === '{') depth++;
		else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
	}
	throw new Error(`${name} has no end`);
}

// The button marked pressed in a group, read from the served page.
function pressedIn(html, groupId, attr) {
	const start = html.indexOf(`id="${groupId}"`);
	if (start < 0) throw new Error(`#${groupId} not found`);
	const end = html.indexOf('</div>', start);
	const group = html.slice(start, end);
	const buttons = [...group.matchAll(/<button[\s\S]*?>/g)].map((m) => m[0]);
	const pressed = buttons.filter((b) => /aria-pressed="true"/.test(b));
	expect(pressed, `#${groupId} has exactly one pressed button`).toHaveLength(1);
	return pressed[0].match(new RegExp(`${attr}="([^"]+)"`))?.[1];
}

describe('the page defaults are the server defaults', () => {
	it('tier, path and aspect ratio', () => {
		expect(PAGE_DEFAULT_TIER).toBe(DEFAULT_TIER);
		expect(PAGE_DEFAULT_ENGINE.path).toBe(DEFAULT_PATH);
		expect(PAGE_DEFAULT_ASPECT).toBe(DEFAULT_ASPECT_RATIO);
	});

	it('the default engine names no backend, so the API default serves it', () => {
		expect(PAGE_DEFAULT_ENGINE.backend).toBeNull();
	});
});

const PAGES = [
	{ name: '/forge', html: 'pages/forge.html', tierGroup: 'tier', aspectGroup: 'aspect' },
	{ name: 'Forge Studio', html: 'pages/forge-studio.html', tierGroup: 'tier', aspectGroup: 'aspect' },
];

describe.each(PAGES)('$name starts on the defaults', ({ html, tierGroup, aspectGroup }) => {
	const page = read(html);
	it('the pressed tier button', () => {
		expect(pressedIn(page, tierGroup, 'data-tier')).toBe(PAGE_DEFAULT_TIER);
	});
	it('the pressed aspect button', () => {
		expect(pressedIn(page, aspectGroup, 'data-aspect')).toBe(PAGE_DEFAULT_ASPECT);
	});
});

const SCRIPTS = [
	{ name: '/forge', js: 'src/forge.js', vars: ['aspectRatio', 'selectedTier'] },
	{ name: 'Forge Studio', js: 'src/forge-studio/forge.js', vars: ['aspectRatio', 'selectedTier'] },
	{ name: 'home widget', js: 'src/home-forge-controls.js', vars: ['selectedAspect', 'selectedTier'] },
];

describe.each(SCRIPTS)('$name starts from the shared defaults', ({ js, vars }) => {
	const src = read(js);
	it('imports the defaults rather than keeping its own copy', () => {
		expect(src).toMatch(/import\s*\{[^}]*PAGE_DEFAULT_TIER[^}]*\}\s*from\s*'[./]*\/?forge-control-state\.js'/);
		expect(src).toMatch(/import\s*\{[^}]*PAGE_DEFAULT_ASPECT[^}]*\}\s*from\s*'[./]*\/?forge-control-state\.js'/);
	});
	it.each(vars)('%s holds no literal default', (v) => {
		expect(src).not.toMatch(new RegExp(`let ${v} = '`));
	});
});

describe('Forge Studio sends only what the engine honors', () => {
	const src = read('src/forge-studio/forge.js');
	const studioHtml = read('pages/forge-studio.html');

	it('starts on the API default engine, not a guessed backend', () => {
		expect(src).toMatch(/let selectedEngine = \{\s*\.\.\.PAGE_DEFAULT_ENGINE\s*\}/);
		expect(src).not.toMatch(/fallbackId = catalog\.default_backend\?\.image \|\| 'trellis'/);
	});

	it('every generation body goes through honoredRequest', () => {
		// Built once in composeJobBody (it is recorded before the POST and resent
		// whole after a reload); startJob only sends it.
		expect(fnBody(src, 'composeJobBody')).toMatch(/honoredRequest\(/);
		expect(fnBody(src, 'startJob')).not.toMatch(/image_urls:|aspect_ratio:/);
	});

	it('a tier the engine ignores is locked with its reason, and the tier falls back to the default', () => {
		const body = fnBody(src, 'applyLaneControls');
		expect(body).toMatch(/tierLocked/);
		expect(body).toMatch(/tierReason/);
		expect(body).toMatch(/selectTier\(PAGE_DEFAULT_TIER\)/);
		expect(fnBody(src, 'updateAspectVisibility')).toMatch(/controlStateFor\(/);
		expect(fnBody(src, 'selectTier')).toMatch(/tierLocked/);
		expect(studioHtml).toMatch(/id="forge-tier-note"[^>]*aria-live="polite"/);
	});

	it('the words-beside-a-photo box says whether the engine reads them', () => {
		expect(fnBody(src, 'applyLaneControls')).toMatch(/guidancePlaceholder/);
	});
});
