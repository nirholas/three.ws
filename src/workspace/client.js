// Browser client for the team asset store (api/_lib/asset-store/routes.js).
// Every call goes through apiFetch (session, CSRF, retry) and readJson (typed
// errors with a message written for the user), and answers the unwrapped `data`.

import { apiFetch } from '../api.js';
import { readJson } from '../shared/api-json.js';

const BASE = '/api/workspaces';

async function call(path, { method = 'GET', body, signal, allowAnonymous = false } = {}) {
	const init = { method, signal, allowAnonymous };
	if (body !== undefined) {
		init.headers = { 'content-type': 'application/json' };
		init.body = JSON.stringify(body);
	}
	const res = await apiFetch(`${BASE}${path}`, init);
	const json = await readJson(res);
	return json?.data ?? json;
}

const qs = (params) => {
	const p = new URLSearchParams();
	for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
	const s = p.toString();
	return s ? `?${s}` : '';
};

// allowAnonymous: a caller with a designed signed-out state (Scene Studio's
// Assets tab, on a page open to everyone) gets the 401 back instead of a page
// redirect to /login.
export const listWorkspaces = ({ allowAnonymous = false } = {}) => call('', { allowAnonymous }).then((d) => d.workspaces);
export const createWorkspace = (name) => call('', { method: 'POST', body: { name } }).then((d) => d.workspace);
export const getWorkspace = (id) => call(`/${id}`);
export const renameWorkspace = (id, name) => call(`/${id}`, { method: 'PATCH', body: { name } }).then((d) => d.workspace);
export const listMembers = (id) => call(`/${id}/members`).then((d) => d.members);
export const setMemberRole = (id, userId, role) => call(`/${id}/members/${userId}`, { method: 'PATCH', body: { role } });
export const removeMember = (id, userId) => call(`/${id}/members/${userId}`, { method: 'DELETE' });
export const createInvite = (id, role) => call(`/${id}/invites`, { method: 'POST', body: { role } });
export const revokeInvites = (id) => call(`/${id}/invites`, { method: 'DELETE' });
export const previewInvite = (token) => call(`/invites/${encodeURIComponent(token)}`, { allowAnonymous: true });
export const acceptInvite = (token) => call(`/invites/${encodeURIComponent(token)}/accept`, { method: 'POST', body: {} });

export const searchAssets = (id, params, signal) => call(`/${id}/assets${qs(params)}`, { signal });
export const getAsset = (id, assetId) => call(`/${id}/assets/${assetId}`).then((d) => d.asset);
export const createAsset = (id, body) => call(`/${id}/assets`, { method: 'POST', body });
export const publishVersion = (id, assetId, body) => call(`/${id}/assets/${assetId}/versions`, { method: 'POST', body });
export const patchAsset = (id, assetId, body) => call(`/${id}/assets/${assetId}`, { method: 'PATCH', body }).then((d) => d.asset);
export const listReferences = (id, assetId) => call(`/${id}/assets/${assetId}/references`).then((d) => d.references);

export const syncRefs = (id, body) => call(`/${id}/references/sync`, { method: 'POST', body });
export const resolveRefs = (refs) => call('/references/resolve', { method: 'POST', body: { refs } }).then((d) => d.refs);

/**
 * Upload a GLB straight to object storage and answer the `source` to send with
 * createAsset or publishVersion. Rejects with a readable error when storage is
 * not configured, so the caller can steer the user to a public link.
 */
export async function uploadGlb(id, file) {
	const slot = await call(`/${id}/uploads`, { method: 'POST', body: {} });
	if (file.size > slot.max_bytes) {
		throw Object.assign(new Error(`That file is ${(file.size / 1048576).toFixed(1)} MB. The limit is ${Math.round(slot.max_bytes / 1048576)} MB.`), { code: 'too_large' });
	}
	const put = await fetch(slot.upload_url, { method: slot.method, headers: slot.headers, body: file });
	if (!put.ok) throw Object.assign(new Error(`The upload was refused (${put.status}). Try again.`), { code: 'upload_failed' });
	return { storage_key: slot.storage_key };
}

/** Download the OpenUSD package for a list of placed instances. */
export async function exportUsd(id, { title, instances }) {
	const res = await apiFetch(`${BASE}/${id}/export/usd`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title, instances }),
		timeoutMs: 120_000,
	});
	if (!res.ok) await readJson(res);
	let report = null;
	try {
		report = JSON.parse(decodeURIComponent(res.headers.get('x-usd-report') || ''));
	} catch {
		report = null;
	}
	const disposition = res.headers.get('content-disposition') || '';
	const filename = /filename="([^"]+)"/.exec(disposition)?.[1] || 'scene-usd.zip';
	return { blob: await res.blob(), filename, report };
}

export const CLASSES = ['prop', 'furniture', 'character', 'vehicle', 'machine', 'building', 'vegetation', 'tool', 'electronics', 'decor', 'container', 'other'];
