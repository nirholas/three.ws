// Scrub operational detail from health payloads that anyone on the internet can
// read (/api/healthz, /api/health). The status vocabulary and numbers stay; what
// goes is what an attacker could use for recon: service-account emails, and raw
// upstream error bodies that a probe copied into its `detail` string.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// A probe that quotes an upstream HTTP error appends the (truncated) JSON body.
// Cut from the opening brace to the next ")" or the end of the string.
const JSON_BODY = /\{[^)]*/g;

export function redactPublicString(s) {
	return s.replace(JSON_BODY, '[upstream body omitted]').replace(EMAIL, '[account]');
}

export function redactPublicHealth(value) {
	if (typeof value === 'string') return redactPublicString(value);
	if (Array.isArray(value)) return value.map(redactPublicHealth);
	if (value && typeof value === 'object') {
		const out = {};
		for (const [k, v] of Object.entries(value)) out[k] = redactPublicHealth(v);
		return out;
	}
	return value;
}
