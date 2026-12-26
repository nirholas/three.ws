// "Generate on your computer instead": the way forward when no free engine can
// take a job. One rule and one button for /forge, /forge-studio and the homepage
// generator, so the three never disagree about when to offer it.
//
// Every button is a link to /forge-local marked data-local-generate. /forge
// starts its own in-page engine from it (src/forge.js); the other two follow it.

import { t as ft } from './forge-i18n.js';
import { isPhone } from './forge-local/device.js';
import { announcePolite } from './forge-sr.js';
import './forge-local-offer.css';

export const LOCAL_FORGE_HREF = '/forge-local';

export const localOfferLabel = () => ft('forge.ui.local_offer', 'Generate on your computer instead (free, uses your GPU)');

// Answers that say outright that no free engine can take the job. Any other
// failure is checked against the live status instead.
const NO_FREE_LANE = new Set([
	'free_lane_unavailable',
	'provider_busy',
	'generation_unavailable',
	'no_engine_in_region',
	'unconfigured',
	// Every engine parks its result in our storage; this computer keeps its own.
	'storage_unavailable',
]);

/**
 * Whether a failed generation says no free engine could take it. An answer that
 * names other engines counts only when none of them is free.
 * @param {{ code?: string, retryBackends?: string[] }|null} err
 * @param {(id: string) => boolean} [isFree]
 */
export function failedForNoFreeLane(err, isFree = () => true) {
	if (err?.retryBackends?.length) return !err.retryBackends.some(isFree);
	return NO_FREE_LANE.has(err?.code);
}

/** Whether a ?status=1 answer has no free engine for this input ('text' or 'photo'). */
export function statusHasNoFreeLane(status, input) {
	return status?.code === 'down' || status?.accepts?.[input] === false;
}

/**
 * The offer inside one page's error panel. While it shows, it is the panel's
 * primary button and Try again steps back to secondary.
 *
 * @param {object} opts
 * @param {HTMLElement|null} opts.host wraps the link and its note, `hidden` at rest
 * @param {HTMLElement|null} opts.retry the page's Try again button
 * @param {string} [opts.primaryClass] class of a primary button on this page
 * @param {string} [opts.secondaryClass] class of a secondary one
 * @param {() => Promise<object|null>} opts.readStatus the ?status=1 answer
 * @param {() => { note?: string, able?: boolean }} [opts.describe] what this
 *   device can do. `able: false` keeps the offer but leaves Try again primary.
 */
export function createLocalOffer({ host, retry, primaryClass = '', secondaryClass = '', readStatus, describe }) {
	const link = host?.querySelector('a');
	const note = host?.querySelector('.local-offer__note');
	let turn = 0;

	function rank(el, primary) {
		if (primaryClass) el?.classList.toggle(primaryClass, primary);
		if (secondaryClass) el?.classList.toggle(secondaryClass, !primary);
	}

	function render() {
		if (!host || host.hidden) return false;
		const device = describe
			? describe()
			: isPhone()
				? { able: false, note: ft('forge.ui.browser_phone', 'It needs a laptop or desktop.') }
				: {};
		const able = device.able !== false;
		note.textContent = device.note || ft('forge.ui.local_offer_note', 'Builds from a photo, in your browser. Nothing to install.');
		rank(link, able);
		rank(retry, !able);
		return able;
	}

	function show() {
		host.hidden = false;
		return render();
	}

	function hide() {
		turn += 1;
		if (!host || host.hidden) return;
		host.hidden = true;
		rank(retry, true);
	}

	/** Offer it for this failure if no free engine can take the job. Call once the panel is showing. */
	async function consider(err, { input = 'text', isFree } = {}) {
		hide();
		if (!host) return;
		if (failedForNoFreeLane(err, isFree)) {
			const able = show();
			// Focus goes to the primary action, unless the reader is somewhere else.
			const at = document.activeElement;
			if (able && (!at || at === document.body || host.parentElement.contains(at))) link.focus({ preventScroll: true });
			return;
		}
		const mine = turn;
		const status = await readStatus();
		if (mine !== turn || !statusHasNoFreeLane(status, input)) return;
		show();
		announcePolite(link.textContent);
	}

	return { consider, hide, render };
}
