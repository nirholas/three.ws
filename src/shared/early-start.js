// Ask an EU or UK buyer whether to start the service now, before they pay.
// Why, and what the server records: api/legal/early-start.js.
//
// Call it before the payment step, and stop when it resolves false. It resolves
// true at once for buyers elsewhere, and when the check cannot be made: a
// purchase must never fail because of it.

import { confirmAction } from './confirm-action.js';

export const EARLY_START_TEXT =
	'You have 14 days to change your mind about this purchase. Do you want it to start now, before those 14 days are over?\n\n' +
	'If you cancel within 14 days, we refund the part you have not used. You lose the right to cancel once everything you paid for has been delivered.';

export async function confirmEarlyStart({ item, name }, { fetchImpl = fetch, confirm = confirmAction } = {}) {
	const applies = await fetchImpl('/api/legal/early-start', { credentials: 'include' })
		.then((r) => (r.ok ? r.json() : null))
		.then((d) => d?.applies === true)
		.catch(() => false);
	if (!applies) return true;
	const yes = await confirm({ title: `Start ${name} now?`, message: EARLY_START_TEXT, confirmLabel: 'Yes, start now' });
	if (!yes) return false;
	await fetchImpl('/api/legal/early-start', {
		method: 'POST',
		credentials: 'include',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ item, path: globalThis.location?.pathname }),
	}).catch(() => {});
	return true;
}
