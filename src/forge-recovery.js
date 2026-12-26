// The one next step a Forge error panel recommends.
//
// src/forge-errors.js already says, for every error, whether the same request
// can succeed and what the person has to change. /forge and /forge-studio showed
// "Try again" for all of them, so a rejected photo or an engine that is switched
// off led back to the same refusal. This module turns the answer into the panel's
// main button, and keeps exactly one button primary at a time.
//
//   retry   send it again (or check on a job that is still running)
//   edit    change the prompt, photo or drawing, then generate
//   engine  pick another engine
//   reload  the page is out of date
//   back    nothing to retry: back to the prompt
//
// When no free engine can take the job, src/forge-local-offer.js leads instead.

import { t as ft } from './forge-i18n.js';
import { forgeErrorDescriptor } from './forge-errors.js';
import { keepsInflight } from './forge-inflight.js';

const STEP_FOR_ACTION = { edit_input: 'edit', switch_engine: 'engine', reload: 'reload' };

/**
 * @param {unknown} err what the run threw, or null when the page made the message
 * @param {{ canRetry?: boolean }} [opts] whether the page still has the job to resend
 * @returns {'retry'|'edit'|'engine'|'reload'|'back'}
 */
export function recoveryFor(err, { canRetry = true } = {}) {
	if (keepsInflight(err)) return 'retry';
	if (err?.regionRestricted) return 'engine';
	if (err) {
		const d = forgeErrorDescriptor(err, 'generation_failed');
		// Every engine is excluded here, so the picker has nothing to offer.
		if (d.code === 'no_engine_in_region') return 'back';
		// Topping up is one way on; a free engine is the one that works right now.
		if (d.code === 'insufficient_credits') return 'engine';
		if (d.retry === 'never' && STEP_FOR_ACTION[d.action]) return STEP_FOR_ACTION[d.action];
	}
	return canRetry ? 'retry' : 'back';
}

/**
 * The job a saved in-flight record describes, so Try again still works after a
 * reload. Null when it cannot be rebuilt: a drawing needs its own engine set.
 * The payment proof is single-use and never replayed.
 * @param {{ body?: Record<string, any>|null }|null} record
 */
export function jobFromRecord(record) {
	const body = record?.body;
	if (!body || body.path === 'sketch') return null;
	const prompt = typeof body.prompt === 'string' ? body.prompt : '';
	const imageUrls = Array.isArray(body.image_urls) ? body.image_urls : [];
	if (!prompt && !imageUrls.length) return null;
	return { prompt, imageUrls, ...(Number.isInteger(body.seed) && { seed: body.seed }) };
}

function stepLabel(kind, mode) {
	if (kind === 'engine') return ['forge.ui.recover_engine', ft('forge.ui.recover_engine', 'Choose another engine')];
	if (kind === 'reload') return ['forge.ui.recover_reload', ft('forge.ui.recover_reload', 'Reload the page')];
	if (kind === 'back') return ['forge.ui.recover_back', ft('forge.ui.recover_back', 'Back to the prompt')];
	if (mode === 'image') return ['forge.ui.recover_photo', ft('forge.ui.recover_photo', 'Change the photo')];
	if (mode === 'sketch') return ['forge.ui.recover_drawing', ft('forge.ui.recover_drawing', 'Change the drawing')];
	return ['forge.ui.recover_prompt', ft('forge.ui.recover_prompt', 'Edit the prompt')];
}

/** What the empty stage asks for on each input tab. */
export function emptyStageLabel(mode) {
	if (mode === 'image') return { key: 'forge.ui.empty_photo', text: ft('forge.ui.empty_photo', 'Add a photo to generate') };
	if (mode === 'sketch') return { key: 'forge.ui.empty_drawing', text: ft('forge.ui.empty_drawing', 'Add a drawing to generate') };
	return { key: 'forge.enter_a_prompt_to_generate', text: ft('forge.enter_a_prompt_to_generate', 'Enter a prompt to generate') };
}

/**
 * The error panel's main button.
 *
 * @param {object} opts
 * @param {HTMLElement|null} opts.retry the panel's Try again button
 * @param {HTMLElement|null} opts.lanes the group of other actions beside it
 * @param {string} [opts.primaryClass] class of a primary button on this page
 * @param {string} [opts.secondaryClass] class of a secondary one
 * @param {() => void} opts.onEdit back to the composer, on the input to change
 * @param {() => void} opts.onEngine to the engine picker
 * @param {() => void} opts.onReload reload, keeping the composer
 */
export function createRecoveryAction({ retry, lanes, primaryClass = '', secondaryClass = '', onEdit, onEngine, onReload }) {
	const handlers = { edit: onEdit, back: onEdit, engine: onEngine, reload: onReload };
	let kind = 'retry';
	let original = null;

	function rank(el, primary) {
		if (primaryClass) el?.classList.toggle(primaryClass, primary);
		if (secondaryClass) el?.classList.toggle(secondaryClass, !primary);
		// The engine buttons are built with this class on both pages.
		if (primary) el?.classList.remove('btn-ghost');
	}

	/** Put the button back to Try again. */
	function reset() {
		kind = 'retry';
		rank(retry, true);
		if (!original) return;
		retry.dataset.i18n = original.key;
		retry.textContent = original.text;
		original = null;
	}

	/** Make the button the step for this failure. `mode` is the open input tab. */
	function show(next, mode) {
		reset();
		if (!retry || next === 'retry') return;
		kind = next;
		original = { key: retry.dataset.i18n, text: retry.textContent };
		// The key goes with the text, so a language switch relabels it correctly.
		const [key, text] = stepLabel(next, mode);
		retry.dataset.i18n = key;
		retry.textContent = text;
	}

	/** Do the step. False when it is a plain retry, which the page runs itself. */
	function perform() {
		const handler = handlers[kind];
		if (!handler) return false;
		handler();
		return true;
	}

	/** Recommend this button instead, and step the main one back. */
	function lead(button) {
		const at = document.activeElement;
		rank(button, true);
		rank(retry, false);
		if (!at || at === document.body || at === retry) button.focus({ preventScroll: true });
	}

	/** The offer to build on this computer took the lead: nothing else stays primary. */
	function yieldTo(host) {
		const link = host && !host.hidden ? host.querySelector('a') : null;
		if (!link || (secondaryClass && link.classList.contains(secondaryClass))) return;
		for (const b of lanes?.querySelectorAll('button, a') || []) rank(b, false);
	}

	return { show, reset, perform, lead, yieldTo };
}
