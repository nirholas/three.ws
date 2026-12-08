// What the Forge says when a /forge?share=<id> link does not open a model.
//
// Every "your model is ready" notice (bell, push, email) links to the model's
// share address. A private model opens only for its maker, so the creator who
// taps that link on a phone where they are not signed in gets nothing back from
// /api/forge-creation. Telling them the model "isn't available" would be wrong:
// it is waiting behind sign-in. A signed-out visitor is therefore offered
// sign-in that returns to the same share address (forgeAuthHref keeps the query
// and refuses anything off the site); a signed-in visitor, or one whose state
// the probe could not read, is told plainly that the model cannot be opened.

import { forgeAuthHref } from './forge-sign-in-return.js';

/**
 * @param {'in' | 'out' | 'unknown'} state from accountState()
 * @param {{ pathname?: string, search?: string, hash?: string }} loc
 * @returns {{ title: string, message: string, signIn: { href: string, label: string } | null }}
 */
export function sharedCreationMiss(state, loc) {
	if (state === 'out') {
		return {
			title: 'Sign in to open this model',
			message:
				'This model is private or no longer shared. If you made it, sign in and it opens right here.',
			signIn: { href: forgeAuthHref('login', loc), label: 'Sign in' },
		};
	}
	return {
		title: 'Model not found',
		message:
			"This shared creation isn't available. It may have been removed, made private by its creator, or still be generating.",
		signIn: null,
	};
}
