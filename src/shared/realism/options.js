/**
 * The one switch for the render-realism stack (orders 888 to 892).
 *
 * Input is `options.realism` from the Viewer constructor, the `realism`
 * attribute of `<agent-3d>`, or the page's `?realism=` query. Forms:
 *   undefined / null / true / "" / "on"   every feature on (the default)
 *   false / "off" / "none" / "false" / "0" every feature off
 *   "sss,eyes" or ["sss", "eyes"]          only the named features on
 *   { sss: false }                         every key on unless it is false
 *
 * Low-power devices (see viewerLooksLowPower in viewer.js) turn off the
 * features listed in `lowPowerOff` unless the caller named them explicitly
 * (a comma-list entry or `{ sss: true }`).
 */

export const REALISM_KEYS = Object.freeze(['sss', 'skinDetail', 'eyes', 'hair']);

/** Features that cost a full-screen pass, so low-power devices skip them by default. */
export const LOW_POWER_OFF = Object.freeze(['sss']);

const OFF_WORDS = new Set(['off', 'none', 'false', '0', 'no']);
const ON_WORDS = new Set(['', 'on', 'true', '1', 'yes', 'all']);

// "skin-detail", "skin_detail" and "skindetail" all name the skinDetail key.
const KEY_BY_FLAT_NAME = new Map(REALISM_KEYS.map((k) => [k.toLowerCase(), k]));

function flatName(name) {
	return String(name).trim().toLowerCase().replace(/[-_\s]/g, '');
}

function allOn() {
	return Object.fromEntries(REALISM_KEYS.map((k) => [k, true]));
}

function allOff() {
	return Object.fromEntries(REALISM_KEYS.map((k) => [k, false]));
}

/**
 * Parse `input` into `{ enabled, explicit }`: the per-key switch and the set of
 * keys the caller asked for by name (those survive the low-power rule).
 */
function parse(input) {
	if (input === undefined || input === null || input === true) {
		return { enabled: allOn(), explicit: new Set() };
	}
	if (input === false) return { enabled: allOff(), explicit: new Set() };

	if (typeof input === 'string' || Array.isArray(input)) {
		const words = (Array.isArray(input) ? input : String(input).split(',')).map(flatName);
		if (words.length === 1 && OFF_WORDS.has(words[0])) return { enabled: allOff(), explicit: new Set() };
		const named = words.map((w) => KEY_BY_FLAT_NAME.get(w)).filter(Boolean);
		// Nothing recognisable ("", "on", a typo): keep the default rather than
		// silently turning the whole stack off.
		if (!named.length || words.every((w) => ON_WORDS.has(w))) {
			return { enabled: allOn(), explicit: new Set() };
		}
		const enabled = allOff();
		for (const k of named) enabled[k] = true;
		return { enabled, explicit: new Set(named) };
	}

	if (typeof input === 'object') {
		const enabled = allOn();
		const explicit = new Set();
		for (const k of REALISM_KEYS) {
			if (input[k] === false) enabled[k] = false;
			else if (input[k] === true) explicit.add(k);
		}
		return { enabled, explicit };
	}
	return { enabled: allOn(), explicit: new Set() };
}

/**
 * @param {boolean|string|string[]|Record<string, boolean>|null|undefined} input
 * @param {{ lowPower?: boolean, lowPowerOff?: readonly string[] }} [ctx]
 * @returns {{ sss: boolean, skinDetail: boolean, eyes: boolean, hair: boolean }}
 */
export function resolveRealismOptions(input, { lowPower = false, lowPowerOff = LOW_POWER_OFF } = {}) {
	const { enabled, explicit } = parse(input);
	if (lowPower) {
		for (const k of lowPowerOff) {
			if (k in enabled && !explicit.has(k)) enabled[k] = false;
		}
	}
	return {
		sss: enabled.sss,
		skinDetail: enabled.skinDetail,
		eyes: enabled.eyes,
		hair: enabled.hair,
	};
}

/** True when every feature is off (the viewer can skip realism work entirely). */
export function realismIsOff(resolved) {
	return REALISM_KEYS.every((k) => !resolved[k]);
}
