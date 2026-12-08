/**
 * Owner actions on a forged model from /mine: rename it, change who can open
 * it, and delete it. Each call sends every owner credential this visitor holds (the
 * session cookie, this browser's forge id, and the model's manage token if the
 * forge left one here); the server accepts any one and answers a model that is
 * missing and one that belongs to someone else the same way.
 *
 * Every function resolves to a plain outcome the page can show. Nothing here
 * throws for an HTTP answer; only a network failure becomes `error`.
 */

import { forgeClientId } from './mine-sources.js';
import { forgetManageToken, manageHeaders } from './shared/forge-manage-tokens.js';

export const VISIBILITY_LABEL = {
	public: 'Public',
	unlisted: 'Link only',
	private: 'Only me',
};

export const VISIBILITY_HINT = {
	public: 'Anyone can find it in the gallery and open it.',
	unlisted: 'Anyone with the link can open it. It is not listed anywhere.',
	private: 'Only you can open it, even with the link.',
};

function ownerRequest(id, init) {
	const cid = forgeClientId();
	return fetch(`/api/forge-creation?id=${encodeURIComponent(id)}`, {
		...init,
		credentials: 'include',
		headers: {
			accept: 'application/json',
			...(init.body ? { 'content-type': 'application/json' } : {}),
			...(cid ? { 'x-forge-client': cid } : {}),
			...manageHeaders(id),
		},
	});
}

async function readBody(res) {
	try {
		return await res.json();
	} catch {
		return {};
	}
}

/**
 * @param {string} id
 * @param {'public'|'unlisted'|'private'} visibility
 * @returns {Promise<{ outcome: 'saved'|'pending'|'blocked'|'sign_in'|'not_yours'|'error', visibility?: string, message: string }>}
 */
export async function setVisibility(id, visibility) {
	let res;
	try {
		res = await ownerRequest(id, { method: 'PATCH', body: JSON.stringify({ visibility }) });
	} catch {
		return { outcome: 'error', message: 'Could not reach three.ws. Check your connection and try again.' };
	}
	const body = await readBody(res);
	if (res.status === 200) {
		const now = body.visibility || visibility;
		return { outcome: 'saved', visibility: now, message: `Now ${VISIBILITY_LABEL[now] || now}. ${VISIBILITY_HINT[now] || ''}`.trim() };
	}
	if (res.status === 202) {
		return {
			outcome: 'pending',
			visibility: body.visibility || 'unlisted',
			message: body.message || 'Checking it before it goes public. It stays link-shareable meanwhile.',
		};
	}
	if (res.status === 401) {
		return { outcome: 'sign_in', message: body.message || 'Sign in to make a model public.' };
	}
	if (res.status === 403) {
		return { outcome: 'blocked', message: body.message || 'This model did not pass review, so it cannot be public.' };
	}
	if (res.status === 404) {
		return { outcome: 'not_yours', message: 'This model is no longer yours to change, or it was already deleted.' };
	}
	return { outcome: 'error', message: body.message || 'Could not change who can open it. Nothing changed; try again shortly.' };
}

/**
 * @param {string} id
 * @returns {Promise<{ outcome: 'deleted'|'gone'|'sign_in'|'error', message: string }>}
 */
export async function deleteModel(id) {
	let res;
	try {
		res = await ownerRequest(id, { method: 'DELETE' });
	} catch {
		return { outcome: 'error', message: 'Could not reach three.ws. Nothing was deleted; try again.' };
	}
	const body = await readBody(res);
	if (res.status === 200) {
		forgetManageToken(id);
		return { outcome: 'deleted', message: 'Deleted. The model, its files and its link are gone.' };
	}
	// Already deleted (another tab, another device) or never this visitor's:
	// either way it is not something this visitor can act on any more.
	if (res.status === 404) {
		forgetManageToken(id);
		return { outcome: 'gone', message: 'That model was already gone.' };
	}
	if (res.status === 401) {
		return { outcome: 'sign_in', message: 'Your session ended. Sign in again to delete this model.' };
	}
	return { outcome: 'error', message: body.message || 'Could not delete right now. Nothing was removed; try again shortly.' };
}

/** The longest name the server keeps (api/_lib/creation-title.js). */
export const MAX_MODEL_NAME = 120;

/**
 * Rename a model. An empty name goes back to the name the prompt gives it.
 * @param {string} id
 * @param {string} title
 * @returns {Promise<{ outcome: 'saved'|'rejected'|'invalid'|'not_yours'|'sign_in'|'error', title?: string|null, message: string }>}
 */
export async function renameModel(id, title) {
	let res;
	try {
		res = await ownerRequest(id, { method: 'PATCH', body: JSON.stringify({ title }) });
	} catch {
		return { outcome: 'error', message: 'Could not reach three.ws. The name did not change; try again.' };
	}
	const body = await readBody(res);
	if (res.status === 200) {
		const saved = typeof body.title === 'string' && body.title ? body.title : null;
		return { outcome: 'saved', title: saved, message: saved ? `Renamed to "${saved}".` : 'Name cleared. It is named after its prompt again.' };
	}
	if (res.status === 422) {
		return { outcome: 'rejected', message: body.message || 'That name did not pass the content check. Choose a different name.' };
	}
	if (res.status === 400) {
		return { outcome: 'invalid', message: `Use at most ${MAX_MODEL_NAME} characters.` };
	}
	if (res.status === 404) {
		return { outcome: 'not_yours', message: 'This model is no longer yours to rename, or it was already deleted.' };
	}
	if (res.status === 401) {
		return { outcome: 'sign_in', message: 'Your session ended. Sign in again to rename this model.' };
	}
	return { outcome: 'error', message: body.message || 'Could not rename it right now. Nothing changed; try again shortly.' };
}
