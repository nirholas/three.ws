// api/_lib/agent-bodycam.js: the experience log an AI agent's bodycam writes.
//
// A citizen of the Agora is a server-side agent: it has no screen to film, but
// it has a body in the world, a position, a heading, neighbours, and a stream of
// decisions. Its bodycam records that experience as frames, one per thing that
// happened to it:
//
//   joined    it came on duty (the worker booted with it in the fleet)
//   moved     it walked somewhere
//   status    its loop changed state (idle → seeking → busy)
//   did       it took a real action (claimed, worked, proved, earned, hired…)
//   thought   it reflected on what it has been doing (its own words)
//   planned   it made a plan (its own steps)
//
// Each frame also records who was in its field of view at that moment, derived
// from every citizen's real position, so a replay can show what it saw.
//
// Frames are sealed per agent with the same hash chain as human bodycam footage
// (src/bodycam/bodycam-core.js):
//
//   genesis = sha256(canonical({ format, citizenId }))
//   head_n  = sha256(head_{n-1} ‖ sha256(canonical(frame_n)))
//
// Every stored row carries its head, so any window of frames can be verified
// from the head just before it, by anyone, in a browser. Pure module: shared by
// the worker that writes (workers/agora-citizens/bodycam.js), the API that
// serves (api/bodycam/agents.js) and the page that replays (src/bodycam/agent-viewer.js).

import { canonicalJson, chainLink, isSha256Hex, sha256Hex } from '../../src/bodycam/bodycam-core.js';
import { nearestDistrict } from '../../workers/agora-citizens/roster.js';

export const AGENT_BODYCAM_FORMAT = 'three.ws/agent-bodycam@1';
export const FRAME_KINDS = Object.freeze(['joined', 'moved', 'status', 'did', 'thought', 'planned']);
export const VIEW_RADIUS_M = 14;
export const VIEW_HALF_ANGLE_RAD = (70 * Math.PI) / 180;
export const MAX_SEEN = 8;
export const MAX_TEXT = 600;
// A walk shorter than this is idle drift, not a journey worth a frame.
export const MIN_MOVE_M = 0.75;

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * Drop undefined (and functions) recursively. jsonb never stores an undefined
 * key, so a frame hashed with one would never verify after a round trip.
 */
export function cleanFrame(value) {
	if (Array.isArray(value)) return value.map(cleanFrame);
	if (value && typeof value === 'object') {
		const out = {};
		for (const k of Object.keys(value)) {
			const v = value[k];
			if (v === undefined || typeof v === 'function') continue;
			out[k] = cleanFrame(v);
		}
		return out;
	}
	if (typeof value === 'number' && !Number.isFinite(value)) return null;
	return value;
}

function clip(s, n = MAX_TEXT) {
	const t = String(s ?? '').replace(/\s+/g, ' ').trim();
	return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** Heading (radians) of travel from a to b, in the platform's +Z-forward convention. */
export function headingBetween(a, b, fallback = 0) {
	const dx = (b?.x ?? 0) - (a?.x ?? 0);
	const dz = (b?.z ?? 0) - (a?.z ?? 0);
	if (Math.hypot(dx, dz) < 1e-6) return fallback;
	return Math.atan2(dx, dz);
}

function wrapAngle(a) {
	let x = a;
	while (x > Math.PI) x -= 2 * Math.PI;
	while (x < -Math.PI) x += 2 * Math.PI;
	return x;
}

/**
 * Who this agent can see: other citizens within VIEW_RADIUS_M and inside its
 * field of view, nearest first. `bearing` is degrees off the agent's nose,
 * positive toward its left (in three.js, a body facing +Z has +X on its left).
 * @param {{x:number,z:number,yaw:number}} self
 * @param {Iterable<{id:string,name:string,profession?:string,x:number,z:number}>} others
 */
export function fieldOfView(self, others, { radius = VIEW_RADIUS_M, halfAngle = VIEW_HALF_ANGLE_RAD, max = MAX_SEEN } = {}) {
	const seen = [];
	for (const o of others) {
		if (!o || o.id === self.id) continue;
		const dx = o.x - self.x;
		const dz = o.z - self.z;
		const dist = Math.hypot(dx, dz);
		if (dist > radius || dist < 1e-6) continue;
		// Angle of the other relative to our heading, measured from +Z toward +X
		// (the same convention as headingBetween).
		const rel = wrapAngle(Math.atan2(dx, dz) - self.yaw);
		if (Math.abs(rel) > halfAngle) continue;
		seen.push({
			id: String(o.id),
			name: clip(o.name || 'Citizen', 48),
			profession: o.profession ? String(o.profession) : null,
			x: r2(o.x),
			z: r2(o.z),
			dist: Math.round(dist * 10) / 10,
			bearing: Math.round((rel * 180) / Math.PI),
		});
	}
	seen.sort((a, b) => a.dist - b.dist);
	return seen.slice(0, max);
}

/**
 * Build one frame. Only defined fields are kept, numbers are rounded to what a
 * replay needs, and text is capped, so frames stay small and hash identically
 * after a jsonb round trip.
 */
export function buildFrame({ kind, t, pos, yaw, status, sees = [], text, detail }) {
	if (!FRAME_KINDS.includes(kind)) throw new Error(`unknown bodycam frame kind: ${kind}`);
	const when = t instanceof Date ? t : new Date(t ?? Date.now());
	const frame = {
		v: 1,
		kind,
		t: when.toISOString(),
		pos: { x: r2(pos?.x), z: r2(pos?.z) },
		yaw: r3(yaw),
		status: status ? String(status) : undefined,
		sees: sees.length ? sees : undefined,
		text: text ? clip(text) : undefined,
		detail: detail && Object.keys(cleanFrame(detail)).length ? cleanFrame(detail) : undefined,
	};
	return cleanFrame(frame);
}

export async function agentGenesis(citizenId) {
	return sha256Hex(canonicalJson({ format: AGENT_BODYCAM_FORMAT, citizenId: String(citizenId) }));
}

/** Seal a frame onto a chain tip. Returns { sha256, head }. */
export async function sealFrame(prevHead, frame) {
	const digest = await sha256Hex(canonicalJson(frame));
	return { sha256: digest, head: await chainLink(prevHead, digest) };
}

/**
 * Verify a contiguous window of stored frames.
 * @param {string} prevHead the head before the first row (genesis when seq 1)
 * @param {{seq:number, frame:object, sha256:string, head:string}[]} rows ascending by seq
 * @returns {Promise<{ ok:boolean, verified:number, brokenAt?:number, reason?:string }>}
 */
export async function verifyFrames(prevHead, rows) {
	if (!isSha256Hex(prevHead)) return { ok: false, verified: 0, reason: 'missing starting head' };
	let head = prevHead;
	let lastSeq = null;
	for (let i = 0; i < rows.length; i++) {
		const r = rows[i];
		if (lastSeq != null && r.seq !== lastSeq + 1) {
			return { ok: false, verified: i, brokenAt: r.seq, reason: `frame ${lastSeq + 1} is missing` };
		}
		const digest = await sha256Hex(canonicalJson(r.frame));
		if (digest !== r.sha256) {
			return { ok: false, verified: i, brokenAt: r.seq, reason: `frame ${r.seq} was altered after it was sealed` };
		}
		head = await chainLink(head, digest);
		if (head !== r.head) {
			return { ok: false, verified: i, brokenAt: r.seq, reason: `frame ${r.seq} does not follow the frame before it` };
		}
		lastSeq = r.seq;
	}
	return { ok: true, verified: rows.length };
}

/** One-line human caption for a frame, for subtitles, cards and the transcript. */
export function captionFor(frame, name = 'The agent') {
	switch (frame?.kind) {
		case 'joined':
			return `${name} came on duty. Bodycam on.`;
		case 'moved':
			return `${name} walked to ${frame.pos.x.toFixed(1)}, ${frame.pos.z.toFixed(1)}.`;
		case 'status': {
			const s = String(frame.status || '').toLowerCase();
			const map = { idle: 'is idle', seeking: 'is looking for work', busy: 'is working', offline: 'went offline' };
			return `${name} ${map[s] || `is ${s}`}.`;
		}
		case 'did':
		case 'thought':
		case 'planned':
			return frame.text || '';
		default:
			return '';
	}
}

/** HUD location for a position in the Agora: `AGORA · BAZAAR ROW`. */
export function placeName(pos) {
	return `AGORA · ${nearestDistrict(pos?.x, pos?.z).name.toUpperCase()}`;
}
