// Holds the homepage hero bar until the Forge module that drives it is in.
//
// src/home-forge.js wires the hero bar (pages/home.html, #hero-forge-form), but
// it loads lazily, when the chamber nears the viewport. On a phone the chamber
// sits about 2000px below the hero, so a visitor who typed a prompt and pressed
// Enter straight away hit a form nothing was listening to: the browser
// submitted it to "/?", reloaded the page and dropped the prompt.
//
// This guard is the only part loaded up front (it is tiny). Until the module
// is in, a submit or a suggestion chip is held, the module is loaded, and the
// same submit or click is replayed to it. Focusing the bar starts the load
// early so the wait is usually zero. If the module cannot load at all, the form
// submits natively to its action, /forge?prompt=..., so the prompt still
// reaches a working Forge.

import { hasEntryDraft } from './forge-entry-handoff.js';

/**
 * @param {{ form: HTMLFormElement | null, input?: HTMLInputElement | null,
 *   tries?: Element | null, load: () => Promise<unknown> }} opts
 */
export function installHeroGuard({ form, input = null, tries = null, load }) {
	if (!form || typeof load !== 'function') return;
	let loaded = false;
	let loading = null;
	const warm = () => {
		// Starts the load in this tick; a synchronous throw becomes a rejection.
		loading ??= (async () => {
			await load();
			loaded = true;
		})();
		return loading;
	};

	// Registered before home-forge.js adds its own listener, so this runs first
	// and steps aside once the module is in.
	form.addEventListener('submit', (e) => {
		if (loaded) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		warm().then(
			() => form.requestSubmit(),
			() => form.submit(),
		);
	});

	tries?.addEventListener('click', (e) => {
		if (loaded) return;
		const chip = e.target?.closest?.('button[data-prompt]');
		if (!chip) return;
		e.stopImmediatePropagation();
		if (input) input.value = chip.dataset.prompt;
		warm().then(
			() => chip.click(),
			() => form.submit(),
		);
	});

	const early = () => {
		warm().catch(() => {});
	};
	form.addEventListener('focusin', early, { once: true });
	form.addEventListener('pointerdown', early, { once: true });
}

/**
 * Whether the Forge module should load with the page instead of on approach: a
 * deep link (/?prompt=..., a shared remix link) drives the hero at once, and a
 * prompt parked before sign-in comes back on return.
 * @param {{ search?: string }} loc
 * @param {Storage | null | undefined} storage
 */
export function bootsEagerly(loc, storage) {
	if (/[?&](?:prompt|p)=/.test(loc?.search || '')) return true;
	return hasEntryDraft(storage, 'home');
}
