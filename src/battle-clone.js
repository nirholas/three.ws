// "Clone the champ": one tap forks a public trader agent's strategy into the
// next Backtest Battle round as a paper entry (POST /api/battle/clone).
//
// Used on the trader profile (/trader/:id) and the Arena's agent drawer. The
// button never moves funds: the clone trades a 1 SOL paper bankroll against
// live bonding curves, and its entry page lists exactly which of the agent's
// rules were carried over and which the paper engine cannot replay.
//
// Outcomes:
//   201/200  land on /battle?entry=<id>, which shows the translation
//   401      sign in, then come back to the clone preview
//   409      already entered this round: open the preview, which offers to
//            replace the queued entry (or explains the round is locked or full)
//   other    say what went wrong where the button is, and keep the button usable

import { apiFetch } from './api.js';

export const CLONE_LABEL = 'Clone into paper battle';

/** The preview page for an agent, where the full translation is shown first. */
export const clonePreviewUrl = (agentId) => `/battle?clone=${encodeURIComponent(agentId)}`;

/**
 * POST the clone. Resolves to where the browser should go next, or throws an
 * Error whose message is written for the person who tapped.
 */
export async function cloneChamp(agentId) {
	// allowAnonymous: a signed-out tap is answered here with a sign-in that
	// returns to the clone preview, not apiFetch's generic redirect.
	const res = await apiFetch('/api/battle/clone', {
		method: 'POST',
		allowAnonymous: true,
		headers: { 'content-type': 'application/json', accept: 'application/json' },
		body: JSON.stringify({ agent_id: agentId }),
	});
	if (res.status === 401) {
		return { redirect: `/login?next=${encodeURIComponent(clonePreviewUrl(agentId))}` };
	}
	const body = await res.json().catch(() => ({}));
	if (res.ok && body?.entry?.id) {
		return { redirect: `/battle?entry=${encodeURIComponent(body.entry.id)}&cloned=1` };
	}
	if (res.status === 409) return { redirect: clonePreviewUrl(agentId) };
	const message = body?.error_description || body?.message;
	if (res.status === 404) throw new Error(message || 'This trader has never set a strategy to clone.');
	if (res.status === 429) throw new Error(message || 'Too many submissions. Wait a minute and try again.');
	throw new Error(message || `Cloning failed (the server answered ${res.status}). Try again in a moment.`);
}

/**
 * Wire every `[data-battle-clone]` button inside `root` (once each). The
 * button's `data-battle-clone` holds the agent id. `onError(message)` shows a
 * failure next to the button; without it the button's title carries it.
 */
export function mountCloneButtons(root, { onError } = {}) {
	for (const btn of root.querySelectorAll('[data-battle-clone]')) {
		if (btn.dataset.battleCloneBound) continue;
		btn.dataset.battleCloneBound = '1';
		btn.addEventListener('click', async (ev) => {
			ev.preventDefault();
			const agentId = btn.dataset.battleClone;
			if (!agentId || btn.getAttribute('aria-busy') === 'true') return;
			const label = btn.textContent;
			btn.setAttribute('aria-busy', 'true');
			btn.disabled = true;
			btn.textContent = 'Cloning…';
			try {
				const { redirect } = await cloneChamp(agentId);
				location.assign(redirect);
			} catch (err) {
				btn.removeAttribute('aria-busy');
				btn.disabled = false;
				btn.textContent = label;
				if (onError) onError(err.message);
				else btn.title = err.message;
			}
		});
	}
}
