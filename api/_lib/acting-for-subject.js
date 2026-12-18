// The subject a service account may act for (acting-for.js), as one pure rule
// shared by the request gate and the store, so a value the gate accepted is the
// only kind of value that is ever written to forge_creations.acting_for.
//
// Only X subjects today: `x:` and the numeric X user id. X ids are unsigned
// 64-bit integers, so at most 20 digits. Anchored, ASCII digits only.

export const SUBJECT_RE = /^x:[0-9]{1,20}$/;

/** True for a well-formed subject string (`x:<1-20 digits>`). PURE. */
export function isValidSubject(value) {
	return typeof value === 'string' && SUBJECT_RE.test(value);
}

/** The subject for a numeric X user id, or null when it is not one. PURE. */
export function xSubject(xUserId) {
	const s = `x:${String(xUserId ?? '').trim()}`;
	return isValidSubject(s) ? s : null;
}
