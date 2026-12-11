// POST /api/bodycam/anchor   { recordingId, head, chunks, bytes, unit, source, startedAt, final }
// GET  /api/bodycam/anchor?recording=<bc_…>   (or ?head=<sha256 hex>)
// --------------------------------------------------------------------------
// Receipts for bodycam footage (docs/bodycam.md). A recording seals its video
// with a SHA-256 hash chain in the browser (src/bodycam/bodycam-core.js) and
// posts the running chain head here every 15 seconds and once when it stops.
// The row is the server's receipt: "this head, covering this many one-second
// chunks, existed by received_at". The /bodycam verifier reads the receipts
// back and accepts one only when the head matches the chain it recomputes from
// the file, so a receipt can never vouch for footage it did not see.
//
// No footage, frame or audio ever reaches this endpoint: a head is 32 bytes.
// Anonymous by design (guests record too); the per-IP limit bounds abuse.

import { cors, json, method, wrap, error, readJson, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { sql } from '../_lib/db.js';
import { isRecordingId, isSha256Hex } from '../../src/bodycam/bodycam-core.js';
import { parseAnchor } from '../_lib/bodycam-anchor.js';

function receiptOf(row) {
	return {
		recordingId: row.recording_id,
		head: row.head,
		chunks: row.chunks,
		bytes: Number(row.bytes),
		unit: row.unit,
		source: row.source,
		startedAt: new Date(row.started_at).toISOString(),
		final: row.final,
		receivedAt: new Date(row.received_at).toISOString(),
	};
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	if (req.method === 'GET') {
		const rl = await limits.bodycamLookupIp(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);
		const recording = String(req.query?.recording ?? '');
		const head = String(req.query?.head ?? '');
		let rows;
		if (recording) {
			if (!isRecordingId(recording)) return error(res, 400, 'invalid_recording', 'not a bodycam recording id');
			rows = await sql`
				select * from bodycam_anchors where recording_id = ${recording} order by chunks asc, received_at asc
			`;
		} else if (head) {
			if (!isSha256Hex(head)) return error(res, 400, 'invalid_head', 'head must be a sha-256 hex digest');
			rows = await sql`select * from bodycam_anchors where head = ${head}`;
		} else {
			return error(res, 400, 'missing_query', 'pass ?recording=<id> or ?head=<sha256>');
		}
		// Receipts never change once written, but new ones arrive while a take
		// is still recording, so a short cache only.
		return json(res, 200, { receipts: rows.map(receiptOf) }, { 'cache-control': 'public, max-age=15' });
	}

	const rl = await limits.bodycamAnchorIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	const parsed = parseAnchor(await readJson(req, 4096));
	if (parsed.error) return error(res, 400, 'invalid_anchor', parsed.error);
	const a = parsed.value;

	// A head names exactly one byte sequence, so a repeat post (a retried
	// request, or the final post of a take that ended right after a periodic
	// one) keeps the first receipt and its original time.
	const inserted = await sql`
		insert into bodycam_anchors (recording_id, head, chunks, bytes, unit, source, started_at, final)
		values (${a.recordingId}, ${a.head}, ${a.chunks}, ${a.bytes}, ${a.unit}, ${a.source}, ${a.startedAt}, ${a.final})
		on conflict (head) do nothing
		returning *
	`;
	let row = inserted[0];
	if (!row) {
		const existing = await sql`select * from bodycam_anchors where head = ${a.head}`;
		row = existing[0];
		if (a.final && row && !row.final && row.recording_id === a.recordingId) {
			const updated = await sql`
				update bodycam_anchors set final = true where id = ${row.id} returning *
			`;
			row = updated[0] || row;
		}
	}
	if (!row) return error(res, 409, 'anchor_conflict', 'could not record the receipt; retry');
	return json(res, inserted[0] ? 201 : 200, receiptOf(row), { 'cache-control': 'no-store' });
});
