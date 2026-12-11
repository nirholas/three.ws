// Validation for bodycam receipt posts (api/bodycam/anchor.js). Pure, so it is
// unit-tested without the HTTP stack: the endpoint is anonymous, and this is
// the only gate between a script and the bodycam_anchors table.

import { BODYCAM_MAX_SECONDS, isRecordingId, isSha256Hex } from '../../src/bodycam/bodycam-core.js';

// A 30-minute take is 1,800 one-second chunks; allow generous slack for
// timeslice jitter without letting a client claim an absurd length.
const MAX_CHUNKS = BODYCAM_MAX_SECONDS * 4;
const MAX_BYTES = 8 * 1024 ** 3;
// startedAt must be a real recent time: no more than a take's length plus an
// hour of clock skew in the past, and no more than five minutes in the future.
const MAX_START_AGE_MS = (BODYCAM_MAX_SECONDS + 3600) * 1000;
const MAX_START_LEAD_MS = 5 * 60 * 1000;

function cleanUnit(u) {
	return String(u ?? '')
		.replace(/[^A-Za-z0-9-]/g, '')
		.slice(0, 40);
}

/** Validate a POST body. Returns { value } or { error } with a human message. */
export function parseAnchor(body, now = Date.now()) {
	if (!body || typeof body !== 'object') return { error: 'expected a JSON object' };
	const { recordingId, head } = body;
	if (!isRecordingId(recordingId)) return { error: 'recordingId is not a bodycam recording id' };
	if (!isSha256Hex(head)) return { error: 'head must be a lowercase sha-256 hex digest' };
	const chunks = Number(body.chunks);
	if (!Number.isInteger(chunks) || chunks < 0 || chunks > MAX_CHUNKS) {
		return { error: `chunks must be an integer from 0 to ${MAX_CHUNKS}` };
	}
	const bytes = Number(body.bytes);
	if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_BYTES) return { error: 'bytes is out of range' };
	const source = body.source === 'site' ? 'site' : body.source === 'world' ? 'world' : null;
	if (!source) return { error: "source must be 'world' or 'site'" };
	const started = Date.parse(body.startedAt);
	if (!Number.isFinite(started)) return { error: 'startedAt must be an ISO timestamp' };
	if (started < now - MAX_START_AGE_MS || started > now + MAX_START_LEAD_MS) {
		return { error: 'startedAt is not a recent time; check the device clock' };
	}
	const unit = cleanUnit(body.unit);
	if (!unit) return { error: 'unit is required' };
	return {
		value: {
			recordingId,
			head,
			chunks,
			bytes,
			unit,
			source,
			startedAt: new Date(started).toISOString(),
			final: body.final === true,
		},
	};
}
