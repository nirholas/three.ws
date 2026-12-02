// Comprehensively sanctioned jurisdictions (ISO 3166-1 alpha-2). Every
// real-money gate refuses these, and an env override may only ADD countries to
// a gate's list, never remove one of these. Shared by the real-funds agreement
// gate and the staked Event Markets region gate.
export const SANCTIONED_COUNTRIES = Object.freeze(new Set(['CU', 'IR', 'KP', 'SY', 'RU', 'BY']));

/**
 * Parse a comma-separated country override and union it with the sanctioned set.
 * @param {string|undefined} raw
 * @param {Iterable<string>} defaults used when raw is unset or empty
 * @returns {Set<string>}
 */
export function blockedCountrySet(raw, defaults = SANCTIONED_COUNTRIES) {
	const extra = raw ? raw.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean) : [...defaults];
	return new Set([...SANCTIONED_COUNTRIES, ...extra]);
}
