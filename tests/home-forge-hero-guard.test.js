// @vitest-environment jsdom
//
// The homepage hero bar is wired by src/home-forge.js, which loads lazily when
// the chamber nears the viewport. On a phone the chamber sits about 2000px
// down, so a visitor who typed into the hero and pressed Enter right away hit a
// form with no handler and no action: the page reloaded to "/?" and the prompt
// was gone. src/home-forge-hero-guard.js holds the submit until the module is
// in, and the form itself now falls back to /forge?prompt= when it cannot load.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { installHeroGuard, bootsEagerly } from '../src/home-forge-hero-guard.js';
import { ENTRY_DRAFT_KEYS } from '../src/forge-entry-handoff.js';

const HOME = readFileSync('pages/home.html', 'utf8');
const HERO = HOME.match(/<form class="hero-forge" id="hero-forge-form"[\s\S]*?<\/form>/)[0];
const TRIES = HOME.match(/<div class="hero-forge-tries"[\s\S]*?<\/div>/)[0];

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

let form;
let input;
let tries;
beforeEach(() => {
	document.body.innerHTML = `${HERO}${TRIES}`;
	form = document.getElementById('hero-forge-form');
	input = document.getElementById('hero-forge-input');
	tries = document.querySelector('.hero-forge-tries');
});

describe('hero bar markup', () => {
	it('submits to /forge with the prompt when no script takes it', () => {
		expect(form.getAttribute('action')).toBe('/forge');
		expect(form.getAttribute('method')).toBe('get');
		expect(input.getAttribute('name')).toBe('prompt');
	});

	it('installs the guard and shares one module load with the lazy loader', () => {
		expect(HOME).toMatch(/import \{ installHeroGuard, bootsEagerly \} from '\/src\/home-forge-hero-guard\.js'/);
		expect(HOME).toMatch(/installHeroGuard\(\{[\s\S]*?load: loadForge/);
	});
});

describe('submit before the Forge module has loaded', () => {
	it('holds the submit, loads the module, then hands the same submit to it', async () => {
		const gate = deferred();
		const load = vi.fn(() => gate.promise);
		installHeroGuard({ form, input, tries, load });
		input.value = 'a brass compass';
		const first = new Event('submit', { cancelable: true });
		form.dispatchEvent(first);
		expect(first.defaultPrevented).toBe(true);
		expect(load).toHaveBeenCalledTimes(1);

		// What home-forge.js registers once it boots.
		const handled = vi.fn((e) => e.preventDefault());
		form.addEventListener('submit', handled);
		gate.resolve();
		await vi.waitFor(() => expect(handled).toHaveBeenCalledTimes(1));
		expect(input.value).toBe('a brass compass');
	});

	it('steps aside once the module is in', async () => {
		const load = vi.fn(async () => undefined);
		installHeroGuard({ form, input, tries, load });
		input.dispatchEvent(new Event('focusin', { bubbles: true }));
		await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
		await Promise.resolve();
		const e = new Event('submit', { cancelable: true });
		form.dispatchEvent(e);
		expect(e.defaultPrevented).toBe(false);
	});

	it('falls back to the full Forge with the prompt when the module cannot load', async () => {
		const load = vi.fn(() => Promise.reject(new Error('chunk failed')));
		form.submit = vi.fn();
		installHeroGuard({ form, input, tries, load });
		input.value = 'a glazed teapot';
		form.dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(form.submit).toHaveBeenCalledTimes(1));
	});

	it('a suggestion chip pressed early fills the bar and runs once loaded', async () => {
		const gate = deferred();
		installHeroGuard({ form, input, tries, load: () => gate.promise });
		const chip = tries.querySelector('button[data-prompt]');
		const handled = vi.fn();
		chip.click();
		expect(input.value).toBe(chip.dataset.prompt);
		tries.addEventListener('click', handled);
		gate.resolve();
		await vi.waitFor(() => expect(handled).toHaveBeenCalledTimes(1));
	});
});

describe('eager boot', () => {
	const storage = (entries = {}) => ({ getItem: (k) => entries[k] ?? null });

	it('boots at once for a deep link or a prompt waiting from sign-in', () => {
		expect(bootsEagerly({ search: '?prompt=fox' }, storage())).toBe(true);
		expect(bootsEagerly({ search: '?p=fox' }, storage())).toBe(true);
		expect(bootsEagerly({ search: '' }, storage({ [ENTRY_DRAFT_KEYS.home]: '{}' }))).toBe(true);
		expect(bootsEagerly({ search: '?ref=x' }, storage())).toBe(false);
		expect(
			bootsEagerly({ search: '' }, {
				getItem() {
					throw new Error('denied');
				},
			}),
		).toBe(false);
	});
});
