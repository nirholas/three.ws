// The twin store: the only module that touches twin_connections credentials,
// twin_samples and twin_write_log.
//
// Same two invariants as api/_lib/home/store.js: a connection row never carries
// `secret_enc` out (the safe column list is built in SQL), and ownership is a
// `where user_id` inside every query so a miss and a wrong-owner both return
// null and nothing here is an oracle for another user's twin ids.

import { createHash } from 'node:crypto';

import { sql } from '../db.js';
import { decryptSecret, encryptSecret } from '../secret-box.js';
import { numericValue, validateBindings } from '../../../src/twin/bindings.js';
import { TWIN_ERR, TwinError } from './adapter.js';

export const TWIN_KINDS = Object.freeze(['mqtt', 'opcua', 'homeassistant']);
export const TWIN_STATUS = Object.freeze({ PENDING: 'pending', CONNECTED: 'connected', UNREACHABLE: 'unreachable', AUTH_FAILED: 'auth_failed', REVOKED: 'revoked' });

const LABEL_MAX = 120;
const DETAIL_MAX = 500;
const SECRET_FIELDS = ['password', 'key', 'cert', 'ca'];
const HISTORY_MAX_POINTS = 2000;
const BUCKET_MS = 60_000;

let safe = null;
function SAFE() {
	if (!safe) {
		safe = sql`id, user_id, label, kind, config, secret_fingerprint, bindings, scene, asset_model, status, status_detail, last_ok_at, created_at, updated_at, revoked_at`;
	}
	return safe;
}

function clean(text, max) {
	return String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

/** Split a request body's connection fields into stored config and the secret to encrypt. */
export function splitSecret(input) {
	const config = {};
	const secret = {};
	for (const [k, v] of Object.entries(input || {})) {
		if (v === undefined || v === null || v === '') continue;
		if (SECRET_FIELDS.includes(k)) secret[k] = String(v);
		else config[k] = v;
	}
	return { config, secret };
}

export function publicTwin(row) {
	if (!row) return null;
	const { secret_enc: _drop, ...rest } = row;
	if (rest.config && 'relayTokenHash' in rest.config) {
		const { relayTokenHash: _hash, ...config } = rest.config;
		rest.config = { ...config, relayTokenSet: true };
	}
	return { ...rest, has_secret: Boolean(row.secret_fingerprint), secret_fingerprint: undefined };
}

export async function createTwin({ userId, label, kind, config = {}, secret = {}, scene = {}, status = TWIN_STATUS.PENDING, statusDetail = null }) {
	if (!userId) throw new TwinError(TWIN_ERR.BAD_CONFIG, 'createTwin needs a userId.');
	if (!TWIN_KINDS.includes(kind)) throw new TwinError(TWIN_ERR.BAD_CONFIG, `kind must be one of ${TWIN_KINDS.join(', ')}.`);
	const hasSecret = Object.keys(secret).length > 0;
	const enc = hasSecret ? await encryptSecret(JSON.stringify(secret)) : null;
	const fingerprint = hasSecret ? createHash('sha256').update(JSON.stringify(secret)).digest('hex') : null;
	const okAt = status === TWIN_STATUS.CONNECTED ? new Date() : null;
	const rows = await sql`
		insert into twin_connections (user_id, label, kind, config, secret_enc, secret_fingerprint, scene, status, status_detail, last_ok_at)
		values (${userId}, ${clean(label, LABEL_MAX) || 'Untitled twin'}, ${kind}, ${JSON.stringify(config)}::jsonb, ${enc}, ${fingerprint},
		        ${JSON.stringify(scene)}::jsonb, ${status}, ${statusDetail ? clean(statusDetail, DETAIL_MAX) : null}, ${okAt})
		returning ${SAFE()}
	`;
	return rows[0];
}

export async function listTwins(userId) {
	if (!userId) return [];
	return sql`select ${SAFE()} from twin_connections where user_id = ${userId} and revoked_at is null order by created_at desc`;
}

export async function getTwin(id, userId) {
	if (!id || !userId || !/^[0-9a-f-]{36}$/i.test(String(id))) return null;
	const rows = await sql`select ${SAFE()} from twin_connections where id = ${id} and user_id = ${userId} and revoked_at is null limit 1`;
	return rows[0] || null;
}

/** The decrypted secret object. Its own export so every plaintext reader is one grep away. */
export async function getDecryptedSecret(id, userId) {
	const rows = await sql`select secret_enc from twin_connections where id = ${id} and user_id = ${userId} and revoked_at is null limit 1`;
	const enc = rows[0]?.secret_enc;
	if (!enc) return {};
	return JSON.parse(await decryptSecret(enc));
}

/** Validates against the same module the browser editor uses, then stores. */
export async function setBindings(id, userId, list) {
	const v = validateBindings(list);
	if (!v.ok) return { ok: false, errors: v.errors };
	const rows = await sql`
		update twin_connections set bindings = ${JSON.stringify(v.bindings)}::jsonb, updated_at = now()
		where id = ${id} and user_id = ${userId} and revoked_at is null returning ${SAFE()}
	`;
	return rows[0] ? { ok: true, twin: rows[0] } : { ok: false, errors: ['No such twin.'], notFound: true };
}

export async function updateTwin(id, userId, { label, scene, assetModel }) {
	const rows = await sql`
		update twin_connections set
			label = coalesce(${label === undefined ? null : clean(label, LABEL_MAX)}, label),
			scene = coalesce(${scene === undefined ? null : JSON.stringify(scene)}::jsonb, scene),
			asset_model = coalesce(${assetModel === undefined ? null : JSON.stringify(assetModel)}::jsonb, asset_model),
			updated_at = now()
		where id = ${id} and user_id = ${userId} and revoked_at is null returning ${SAFE()}
	`;
	return rows[0] || null;
}

export async function recordStatus(id, status, detail = null) {
	await sql`
		update twin_connections set status = ${status}, status_detail = ${detail ? clean(detail, DETAIL_MAX) : null},
			last_ok_at = case when ${status === TWIN_STATUS.CONNECTED} then now() else last_ok_at end,
			updated_at = now()
		where id = ${id} and revoked_at is null
	`;
}

/** Store the sha256 of a freshly minted relay token. Replaces any earlier token. */
export async function setRelayTokenHash(id, userId, hash) {
	const rows = await sql`
		update twin_connections set config = jsonb_set(config, '{relayTokenHash}', to_jsonb(${hash}::text)), updated_at = now()
		where id = ${id} and user_id = ${userId} and revoked_at is null and config->>'relay' = 'true' returning id
	`;
	return Boolean(rows[0]);
}

/** The stored relay token hash of a live twin, for the agent's upgrade request. No owner check: the token is the credential. */
export async function relayTokenHashOf(id) {
	if (!id || !/^[0-9a-f-]{36}$/i.test(String(id))) return null;
	const rows = await sql`select config->>'relayTokenHash' as h from twin_connections where id = ${id} and revoked_at is null limit 1`;
	return rows[0]?.h || null;
}

/** Soft delete; the ciphertext is scrubbed so a revoked row keeps no credential. */
export async function revokeTwin(id, userId) {
	const rows = await sql`
		update twin_connections set revoked_at = now(), status = 'revoked', secret_enc = null, updated_at = now()
		where id = ${id} and user_id = ${userId} and revoked_at is null returning id
	`;
	return Boolean(rows[0]);
}

/**
 * Fold in-memory per-minute aggregates into twin_samples. Idempotent per bucket:
 * a second flush of the same minute widens min and max and adds counts.
 *
 * @param {string} twinId
 * @param {Array<{tag: string, bucket: number, n: number, min: number, max: number, sum: number, last: number, lastAt: number}>} rows
 */
export async function flushSamples(twinId, rows) {
	for (const r of rows) {
		await sql`
			insert into twin_samples (twin_id, tag, bucket, n, min_value, max_value, sum_value, last_value, last_at)
			values (${twinId}, ${r.tag}, ${new Date(r.bucket)}, ${r.n}, ${r.min}, ${r.max}, ${r.sum}, ${r.last}, ${new Date(r.lastAt)})
			on conflict (twin_id, tag, bucket) do update set
				n = twin_samples.n + excluded.n,
				min_value = least(twin_samples.min_value, excluded.min_value),
				max_value = greatest(twin_samples.max_value, excluded.max_value),
				sum_value = twin_samples.sum_value + excluded.sum_value,
				last_value = case when excluded.last_at >= twin_samples.last_at then excluded.last_value else twin_samples.last_value end,
				last_at = greatest(twin_samples.last_at, excluded.last_at)
		`;
	}
}

/** Pure: add one sample to an aggregate map keyed by tag and minute. Returns false for non-numeric values. */
export function aggregateSample(map, tag, value, at) {
	const n = numericValue(value);
	if (n === null) return false;
	const bucket = Math.floor(at / BUCKET_MS) * BUCKET_MS;
	const key = `${bucket}|${tag}`;
	const cur = map.get(key);
	if (!cur) map.set(key, { tag, bucket, n: 1, min: n, max: n, sum: n, last: n, lastAt: at });
	else {
		cur.n += 1;
		cur.min = Math.min(cur.min, n);
		cur.max = Math.max(cur.max, n);
		cur.sum += n;
		if (at >= cur.lastAt) {
			cur.last = n;
			cur.lastAt = at;
		}
	}
	return true;
}

/**
 * History for one tag, re-bucketed to at most `maxPoints` so a month never ships 43k points.
 * @returns {Promise<Array<{t: number, avg: number, min: number, max: number, last: number, n: number}>>}
 */
export async function readHistory(twinId, userId, tag, { from, to, maxPoints = 300 } = {}) {
	const owned = await getTwin(twinId, userId);
	if (!owned) return null;
	const end = to ? new Date(to) : new Date();
	const start = from ? new Date(from) : new Date(end.getTime() - 3_600_000);
	const rows = await sql`
		select bucket, n, min_value, max_value, sum_value, last_value from twin_samples
		where twin_id = ${twinId} and tag = ${tag} and bucket >= ${start} and bucket <= ${end}
		order by bucket asc limit ${HISTORY_MAX_POINTS * 25}
	`;
	const points = rows.map((r) => ({ t: new Date(r.bucket).getTime(), n: Number(r.n), min: r.min_value, max: r.max_value, sum: r.sum_value, last: r.last_value }));
	return rebucket(points, Math.max(10, Math.min(HISTORY_MAX_POINTS, maxPoints)));
}

/** Pure: merge minute rows into at most `maxPoints` wider ones. */
export function rebucket(points, maxPoints) {
	if (points.length <= maxPoints) return points.map(finish);
	const per = Math.ceil(points.length / maxPoints);
	const out = [];
	for (let i = 0; i < points.length; i += per) {
		const group = points.slice(i, i + per);
		out.push(finish({
			t: group[0].t,
			n: group.reduce((a, p) => a + p.n, 0),
			min: Math.min(...group.map((p) => p.min)),
			max: Math.max(...group.map((p) => p.max)),
			sum: group.reduce((a, p) => a + p.sum, 0),
			last: group[group.length - 1].last,
		}));
	}
	return out;
}

function finish(p) {
	return { t: p.t, avg: p.n ? p.sum / p.n : p.last, min: p.min, max: p.max, last: p.last, n: p.n };
}

export function historyCsv(tag, points) {
	// A tag id is plant-controlled text. Quote it, and defuse a leading formula character so a spreadsheet never evaluates it.
	const cell = (s) => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
	const lines = ['time_iso,tag,avg,min,max,last,samples'];
	for (const p of points) lines.push([new Date(p.t).toISOString(), cell(tag), p.avg, p.min, p.max, p.last, p.n].join(','));
	return lines.join('\n') + '\n';
}

export async function logWrite({ twinId, userId, approvalId, tag, value, outcome, detail = null }) {
	await sql`
		insert into twin_write_log (twin_id, user_id, approval_id, tag, value, outcome, detail)
		values (${twinId}, ${userId}, ${approvalId}, ${tag}, ${JSON.stringify(value ?? null)}::jsonb, ${outcome}, ${detail ? clean(detail, DETAIL_MAX) : null})
	`;
}

export async function pruneSamples(retainDays = 90) {
	const cutoff = new Date(Date.now() - retainDays * 86_400_000);
	await sql`delete from twin_samples where bucket < ${cutoff}`;
}
