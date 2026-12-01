// account.js: connect, read and disconnect the three.ws API key. Shared by the
// popup and the settings page. The key lives in chrome.storage.local (this
// device only, never synced) and is checked against /api/me before it is kept.

import { verifyApiKey } from './forge-api.js';

export async function readAccount() {
	const { apiKey, account } = await chrome.storage.local.get(['apiKey', 'account']);
	return apiKey ? { apiKey, account: account || null } : null;
}

/** Verify then store a key. Resolves with the account; throws ForgeError with a readable message. */
export async function connectKey(rawKey) {
	const apiKey = String(rawKey || '').trim();
	const account = await verifyApiKey({ apiKey });
	await chrome.storage.local.set({ apiKey, account });
	return account;
}

export async function disconnectKey() {
	await chrome.storage.local.remove(['apiKey', 'account']);
}
