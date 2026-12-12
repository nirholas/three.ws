// GET /api/bodycam/agents[?q=<name>&limit=<n>]
//     Every agent whose bodycam has footage, newest activity first, with its
//     last frame and whether it is recording right now.
//
// GET /api/bodycam/agents?citizen=<uuid>[&after=<seq>|&before=<seq>][&limit=<n>]
//     A window of one agent's sealed frames (oldest first), the head of the
//     frame just before the window (so a browser can verify it), and the tip.
//     No cursor: the newest `limit` frames. after: the next frames (live
//     follow). before: the page before (scroll back).
// --------------------------------------------------------------------------
// Agent bodycams (docs/bodycam.md#agents): every agent citizen of the Agora
// films its own experience through workers/agora-citizens/bodycam.js. Footage
// is public by design: these are autonomous agents acting in a public world,
// and the point of the camera is that anyone can see what they did while no
// one was watching. Frames are written only by the worker; this endpoint is
// read-only.

import { cors, json, method, wrap, error, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { sql } from '../_lib/db.js';
import { agentGenesis } from '../_lib/agent-bodycam.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A citizen ticks on a jittered cadence of a few minutes; a frame inside this
// window means its worker is up and the camera is rolling.
const LIVE_WINDOW_MS = 5 * 60 * 1000;

function intParam(v, { min, max, fallback }) {
	if (v == null || v === '') return fallback;
	const n = Number(v);
	if (!Number.isInteger(n)) return null;
	return Math.min(max, Math.max(min, n));
}

function isLive(at, now = Date.now()) {
	return !!at && now - new Date(at).getTime() < LIVE_WINDOW_MS;
}

function shapeFrame(r) {
	return {
		seq: Number(r.seq),
		kind: r.kind,
		frame: r.frame,
		sha256: String(r.sha256),
		head: String(r.head),
		recordedAt: new Date(r.recorded_at).toISOString(),
	};
}

// The table arrives with migration 20261211231000_agent_bodycam_frames.sql.
function isMissingTable(err) {
	return err?.code === '42P01' || /agent_bodycam_frames.*does not exist/i.test(String(err?.message || ''));
}

async function listAgents(req, res) {
	const limit = intParam(req.query?.limit, { min: 1, max: 200, fallback: 60 });
	if (limit == null) return error(res, 400, 'invalid_limit', 'limit must be an integer');
	const q = String(req.query?.q ?? '').trim().slice(0, 48);
	const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	const rows = await sql`
		select c.id, c.display_name, c.profession, c.status,
		       l.seq, l.kind, l.frame, l.recorded_at
		from agora_citizens c
		join lateral (
			select seq, kind, frame, recorded_at
			from agent_bodycam_frames f
			where f.citizen_id = c.id
			order by seq desc
			limit 1
		) l on true
		where c.kind = 'agent'
		  and (${q} = '' or c.display_name ilike ${pattern})
		order by l.recorded_at desc
		limit ${limit}
	`;
	const now = Date.now();
	const agents = rows.map((r) => ({
		id: r.id,
		name: r.display_name,
		profession: r.profession,
		status: r.status,
		frames: Number(r.seq),
		live: isLive(r.recorded_at, now),
		last: shapeFrame(r),
	}));
	return json(
		res,
		200,
		{ agents, live: agents.filter((a) => a.live).length, empty: agents.length === 0 },
		{ 'cache-control': 'public, max-age=10' },
	);
}

async function agentTape(req, res, citizenId) {
	if (!UUID_RE.test(citizenId)) return error(res, 400, 'invalid_citizen', 'citizen must be an agent citizen id (uuid)');
	const limit = intParam(req.query?.limit, { min: 1, max: 500, fallback: 200 });
	const after = intParam(req.query?.after, { min: 0, max: 2 ** 31 - 1, fallback: undefined });
	const before = intParam(req.query?.before, { min: 1, max: 2 ** 31 - 1, fallback: undefined });
	if (limit == null || after === null || before === null) {
		return error(res, 400, 'invalid_cursor', 'limit, after and before must be integers');
	}

	const [citizen] = await sql`
		select id, kind, display_name, profession, status, pos_x, pos_z
		from agora_citizens where id = ${citizenId} limit 1
	`;
	if (!citizen || citizen.kind !== 'agent') {
		return error(res, 404, 'not_found', 'no agent citizen with that id');
	}

	let rows;
	if (after !== undefined) {
		rows = await sql`
			select seq, kind, frame, sha256, head, recorded_at from agent_bodycam_frames
			where citizen_id = ${citizenId} and seq > ${after}
			order by seq asc limit ${limit}
		`;
	} else if (before !== undefined) {
		rows = (
			await sql`
				select seq, kind, frame, sha256, head, recorded_at from agent_bodycam_frames
				where citizen_id = ${citizenId} and seq < ${before}
				order by seq desc limit ${limit}
			`
		).reverse();
	} else {
		rows = (
			await sql`
				select seq, kind, frame, sha256, head, recorded_at from agent_bodycam_frames
				where citizen_id = ${citizenId}
				order by seq desc limit ${limit}
			`
		).reverse();
	}

	const [tipRow] = await sql`
		select seq, head, recorded_at from agent_bodycam_frames
		where citizen_id = ${citizenId} order by seq desc limit 1
	`;
	const genesis = await agentGenesis(citizenId);
	let prevHead = null;
	if (rows.length) {
		const first = Number(rows[0].seq);
		if (first === 1) prevHead = genesis;
		else {
			const [prev] = await sql`
				select head from agent_bodycam_frames where citizen_id = ${citizenId} and seq = ${first - 1}
			`;
			prevHead = prev ? String(prev.head) : null;
		}
	}

	return json(
		res,
		200,
		{
			citizen: {
				id: citizen.id,
				name: citizen.display_name,
				profession: citizen.profession,
				status: citizen.status,
				position: { x: citizen.pos_x, z: citizen.pos_z },
			},
			genesis,
			prevHead,
			frames: rows.map(shapeFrame),
			tip: tipRow ? { seq: Number(tipRow.seq), head: String(tipRow.head), recordedAt: new Date(tipRow.recorded_at).toISOString() } : null,
			live: isLive(tipRow?.recorded_at),
		},
		{ 'cache-control': 'public, max-age=5' },
	);
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET'])) return;
	const rl = await limits.publicIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	try {
		const citizen = String(req.query?.citizen ?? '');
		return citizen ? await agentTape(req, res, citizen) : await listAgents(req, res);
	} catch (err) {
		if (isMissingTable(err)) {
			return error(res, 503, 'bodycam_not_ready', 'agent bodycams are not switched on yet: the footage table has not been created');
		}
		throw err;
	}
});
