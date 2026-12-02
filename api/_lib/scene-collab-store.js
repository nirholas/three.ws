// Persistence and access rules for Scene Studio co-editing rooms.
// Schema: api/_lib/migrations/20261201120000_scene_rooms.sql. Protocol and
// document layout: docs/scene-studio-co-editing.md.
import { sql } from './db.js';
import * as Y from 'yjs';
import { randomToken, sha256 } from './crypto.js';

const ROOM_ID = /^[A-Za-z0-9_-]{8,40}$/;
export const ROLES = ['viewer', 'editor'];

export function isRoomId(id) {
	return typeof id === 'string' && ROOM_ID.test(id);
}

const toB64 = (u8) => Buffer.from(u8).toString('base64');
const fromB64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

/** Create a room owned by `ownerId` plus one editor and one viewer link. */
export async function createRoom({ ownerId, title }) {
	const id = randomToken(9);
	const cleanTitle = String(title || 'Untitled scene').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled scene';
	await sql`insert into scene_rooms (id, owner_id, title) values (${id}, ${ownerId}, ${cleanTitle})`;
	const links = {};
	for (const role of ROLES) links[role] = await createLink({ roomId: id, role, createdBy: ownerId });
	return { id, title: cleanTitle, links };
}

/** Mint a new invite token. The plaintext is returned once; only its hash is stored. */
export async function createLink({ roomId, role, createdBy }) {
	if (!ROLES.includes(role)) throw new Error('role must be viewer or editor');
	const token = randomToken(24);
	const hash = await sha256(token);
	await sql`insert into scene_room_links (token_hash, room_id, role, created_by) values (${hash}, ${roomId}, ${role}, ${createdBy})`;
	return token;
}

export async function revokeLinks({ roomId }) {
	await sql`update scene_room_links set revoked_at = now() where room_id = ${roomId} and revoked_at is null`;
}

export async function getRoom(roomId) {
	if (!isRoomId(roomId)) return null;
	const rows = await sql`select id, owner_id, title, created_at, updated_at from scene_rooms where id = ${roomId} limit 1`;
	return rows[0] || null;
}

/**
 * Resolve what a caller may do in a room. The owner (by session) is always an
 * editor. Anyone else needs a live link token, which fixes their role.
 * @returns {Promise<{role: 'viewer'|'editor', owner: boolean, room: object} | null>}
 */
export async function resolveAccess({ roomId, userId, token }) {
	const room = await getRoom(roomId);
	if (!room) return null;
	if (userId && room.owner_id === userId) return { role: 'editor', owner: true, room };
	if (typeof token === 'string' && token.length >= 16 && token.length <= 200) {
		const hash = await sha256(token);
		const rows = await sql`select role from scene_room_links where token_hash = ${hash} and room_id = ${roomId} and revoked_at is null limit 1`;
		if (rows[0]) return { role: rows[0].role, owner: false, room };
	}
	return null;
}

/** Load the persisted document: snapshot first, then the log after it. */
export async function loadState(roomId) {
	const [room] = await sql`select snapshot, snapshot_update_id from scene_rooms where id = ${roomId}`;
	if (!room) return { updates: [], lastId: 0, pending: 0 };
	const rows = await sql`select id, update from scene_room_updates where room_id = ${roomId} and id > ${room.snapshot_update_id} order by id`;
	const updates = [];
	if (room.snapshot) updates.push(fromB64(room.snapshot));
	for (const r of rows) updates.push(fromB64(r.update));
	const lastId = rows.length ? Number(rows[rows.length - 1].id) : Number(room.snapshot_update_id);
	return { updates, lastId, pending: rows.length };
}

/** Append one merged Yjs update; returns its log id. */
export async function appendUpdate({ roomId, update, instance }) {
	const rows = await sql`insert into scene_room_updates (room_id, update, instance) values (${roomId}, ${toB64(update)}, ${instance}) returning id`;
	await sql`update scene_rooms set updated_at = now() where id = ${roomId}`;
	return Number(rows[0].id);
}

/** Updates written by other instances after `afterId`. */
export async function readUpdatesAfter({ roomId, afterId, instance }) {
	const rows = await sql`select id, update, instance from scene_room_updates where room_id = ${roomId} and id > ${afterId} order by id`;
	const foreign = rows.filter((r) => r.instance !== instance).map((r) => fromB64(r.update));
	const lastId = rows.length ? Number(rows[rows.length - 1].id) : afterId;
	return { updates: foreign, lastId };
}

/**
 * Fold the log into the snapshot so it stays short. Only rows older than ten
 * seconds are folded: a bigserial id can commit out of order, and a row that
 * lands behind one already read would otherwise be deleted unseen.
 */
export async function compact(roomId) {
	const [room] = await sql`select snapshot, snapshot_update_id from scene_rooms where id = ${roomId}`;
	if (!room) return false;
	const rows = await sql`select id, update from scene_room_updates where room_id = ${roomId} and id > ${room.snapshot_update_id} and created_at < now() - interval '10 seconds' order by id`;
	if (!rows.length) return false;
	const parts = [];
	if (room.snapshot) parts.push(fromB64(room.snapshot));
	for (const r of rows) parts.push(fromB64(r.update));
	const upToId = Number(rows[rows.length - 1].id);
	const merged = Y.mergeUpdates(parts);
	await sql`update scene_rooms set snapshot = ${toB64(merged)}, snapshot_update_id = ${upToId} where id = ${roomId} and snapshot_update_id < ${upToId}`;
	await sql`delete from scene_room_updates where room_id = ${roomId} and id <= ${upToId}`;
	return true;
}
