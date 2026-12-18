// Workspaces and the job handles that belong to them.
//
// A workspace is the three.ws account a Grok Bot connector signed in as. Its id
// never leaves the server in the clear: storage keys and job handles carry an
// HMAC of it, so a file URL or a handle says nothing about who made it.
//
// A job handle wraps the generator's own job id in a signed envelope that names
// the workspace that started it. get_job opens the envelope and refuses one
// signed for another workspace, so a handle pasted into the wrong Slack channel
// (or guessed) never shows anyone else's model, and a forged or edited handle
// fails the signature check before anything is fetched.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../_lib/env.js';
import { JOB_TTL_MS } from './config.js';

const HANDLE_PREFIX = 'tj1';
const MAX_INNER_LENGTH = 3500;

function secret() {
	return createHmac('sha256', String(env.JWT_SECRET)).update('three-ws:studio-teams:v1').digest();
}

function mac(text) {
	return createHmac('sha256', secret()).update(text).digest('base64url');
}

/** The opaque, stable id of a workspace (24 hex chars), or null when anonymous. */
export function workspaceId(account) {
	const userId = account?.userId;
	if (!userId) return null;
	return createHmac('sha256', secret()).update(`ws:${userId}`).digest('hex').slice(0, 24);
}

/**
 * A signed job handle for `inner` (the generator's job id) owned by `ws`.
 * @param {{ ws: string, inner: string, kind: string, extra?: object, now?: number }} p
 */
export function sealJob({ ws, inner, kind, extra = {}, now = Date.now() }) {
	if (!ws || typeof inner !== 'string' || !inner || inner.length > MAX_INNER_LENGTH) {
		throw new Error('sealJob: a workspace and a job id are required');
	}
	const body = Buffer.from(JSON.stringify({ w: ws, j: inner, k: kind, t: now, x: extra }), 'utf8').toString('base64url');
	return `${HANDLE_PREFIX}.${body}.${mac(`${HANDLE_PREFIX}.${body}`)}`;
}

/**
 * Open a job handle for workspace `ws`.
 * @returns {{ ok: true, inner: string, kind: string, extra: object, issuedAt: number }
 *   | { ok: false, reason: 'malformed'|'bad_signature'|'other_workspace'|'expired' }}
 */
export function openJob(handle, ws, now = Date.now()) {
	const text = String(handle || '').trim();
	const parts = text.split('.');
	if (parts.length !== 3 || parts[0] !== HANDLE_PREFIX || !parts[1] || !parts[2]) return { ok: false, reason: 'malformed' };
	const expected = Buffer.from(mac(`${parts[0]}.${parts[1]}`));
	const given = Buffer.from(parts[2]);
	if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'bad_signature' };
	let payload;
	try {
		payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
	} catch {
		return { ok: false, reason: 'malformed' };
	}
	if (!payload || typeof payload.j !== 'string' || typeof payload.w !== 'string') return { ok: false, reason: 'malformed' };
	if (payload.w !== ws) return { ok: false, reason: 'other_workspace' };
	if (!(Number(payload.t) > 0) || now - Number(payload.t) > JOB_TTL_MS) return { ok: false, reason: 'expired' };
	return { ok: true, inner: payload.j, kind: String(payload.k || 'model'), extra: payload.x && typeof payload.x === 'object' ? payload.x : {}, issuedAt: Number(payload.t) };
}
