/**
 * The satellite's identity: an id and the secret that signs its viewer tokens.
 *
 * It comes from one of two places. `createLocalIdentity` makes one here, for
 * viewers on the local network. `claimPairingCode` redeems a short, single-use
 * code at three.ws, which also gives access to a hub. Either way it is written
 * to disk once and read from there afterwards.
 */

import { randomUUID } from 'node:crypto';
import { access, constants, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { newSecret } from './token.js';

const IDENTITY_FILE = 'identity.json';

/** The house must not wait on a slow server. */
const API_TIMEOUT_MS = 10_000;

/** An identity is far smaller. */
const MAX_REPLY_BYTES = 256 * 1024;

/**
 * Read a stored identity.
 * @param {string} stateDir
 * @returns {Promise<object|null>}
 */
export async function loadIdentity(stateDir) {
	const file = join(stateDir, IDENTITY_FILE);
	let raw;
	try {
		raw = await readFile(file, 'utf8');
	} catch (err) {
		if (err.code === 'ENOENT') return null;
		throw err;
	}
	let identity;
	try {
		identity = JSON.parse(raw);
	} catch {
		// Not the parser's message: it quotes the file, and the file holds the secret.
		throw new Error(`${file} is not valid JSON`);
	}
	if (!identity?.satellite_id || !identity?.secret) return null;
	return identity;
}

/** Create the state directory and check it can be written, before a single-use code is spent. */
export async function prepareStateDir(stateDir) {
	await mkdir(stateDir, { recursive: true });
	await access(stateDir, constants.W_OK);
}

/** An identity that involves no server. It has no hub, so viewers connect on the local network. */
export function createLocalIdentity({ name }) {
	return {
		satellite_id: randomUUID(),
		secret: newSecret(),
		api_base: null,
		hub_url: null,
		agent: null,
		name,
		created_at: new Date().toISOString(),
	};
}

/**
 * Persist an identity, readable by this user only. Written beside the old file
 * and renamed, and flushed before that, so losing power here cannot leave an empty one.
 * @param {string} stateDir
 * @param {object} identity
 */
export async function saveIdentity(stateDir, identity) {
	await mkdir(stateDir, { recursive: true });
	const file = join(stateDir, IDENTITY_FILE);
	const next = `${file}.${process.pid}.tmp`;
	await writeFile(next, `${JSON.stringify(identity, null, '\t')}\n`, { mode: 0o600, flush: true });
	await rename(next, file);
}

/** What the server sent, if it is text. Anything else would stop this start and, once stored, every later one. */
const str = (value) => (typeof value === 'string' && value ? value : null);

/** Send one request to the pairing API. The reply's `body` is null when it was not JSON. */
async function post(apiBase, request, fetchImpl) {
	const res = await fetchImpl(`${apiBase}/api/home/satellite`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(request),
		// The request holds a secret, which must not follow a redirect to another address.
		redirect: 'manual',
		signal: AbortSignal.timeout(API_TIMEOUT_MS),
	});
	if (res.status >= 300 && res.status < 400) {
		await res.body?.cancel();
		return { res, text: 'the server redirects to another address, so set --api-base to that one', body: null };
	}
	const chunks = [];
	let size = 0;
	for await (const chunk of res.body ?? []) {
		size += chunk.length;
		if (size > MAX_REPLY_BYTES) throw new Error('the reply from the server is too long');
		chunks.push(chunk);
	}
	const text = Buffer.concat(chunks).toString('utf8');
	let body = null;
	try {
		body = JSON.parse(text);
	} catch {
		/* the caller says what is wrong */
	}
	return { res, text, body };
}

/**
 * Redeem a pairing code.
 *
 * @param {object} options
 * @param {string} options.apiBase   e.g. https://three.ws
 * @param {string} options.code      The code from three.ws/smart-home/satellite.
 * @param {string} options.name      What the satellite should be called.
 * @param {string} options.version   This service's version.
 * @param {string|null} [options.area]
 * @param {typeof fetch} [options.fetchImpl]
 * @returns {Promise<object>} the identity to persist
 */
export async function claimPairingCode({ apiBase, code, name, version, area = null, fetchImpl = fetch }) {
	const base = apiBase.replace(/\/+$/, '');
	const { res, text, body } = await post(base, { action: 'claim', code, name, version, area }, fetchImpl);
	if (!res.ok) {
		const reason = body?.message || body?.error || text.slice(0, 200) || `HTTP ${res.status}`;
		const err = new Error(`pairing failed: ${reason}`);
		err.status = res.status;
		err.code = body?.error || 'pairing_failed';
		throw err;
	}
	if (!str(body?.satellite_id) || !str(body?.secret)) {
		throw new Error('pairing failed: three.ws did not return a satellite identity');
	}
	return {
		satellite_id: body.satellite_id,
		secret: body.secret,
		api_base: base,
		hub_url: str(body.hub_url),
		hub_token: str(body.hub_token),
		hub_token_exp: body.hub_token_exp || 0,
		agent: body.agent || null,
		name: str(body.name) || name,
		claimed_at: new Date().toISOString(),
	};
}

/**
 * Exchange the stored secret for a fresh hub token. Called at start and before each token expires.
 *
 * @param {object} options
 * @param {object} options.identity
 * @param {typeof fetch} [options.fetchImpl]
 */
export async function refreshHubToken({ identity, fetchImpl = fetch }) {
	const request = { action: 'session', satellite_id: identity.satellite_id, secret: identity.secret };
	const { res, text, body } = await post(identity.api_base, request, fetchImpl);
	if (!res.ok) {
		const err = new Error(`hub session refused: ${body?.message || body?.error || text.slice(0, 200) || `HTTP ${res.status}`}`);
		err.status = res.status;
		err.code = body?.error || 'session_failed';
		throw err;
	}
	if (!body || typeof body !== 'object') throw new Error('hub session refused: the reply was not JSON');
	return {
		hub_url: str(body.hub_url) || identity.hub_url,
		hub_token: str(body.hub_token) || identity.hub_token,
		hub_token_exp: body.hub_token_exp || 0,
		agent: body.agent || identity.agent,
	};
}
