// Tag-to-geometry bindings: the one pure module the twin page and the server
// both import. The page evaluates a binding on every sample to drive a mesh; the
// server validates the same document before it is stored and before an agent
// reads it. No Three.js, no DOM, no network, so a test asserts all of it without
// a GPU and the two sides can never disagree about what a binding means.
//
// A binding ties ONE tag to ONE mesh (by node name) and may carry any mix of:
//   color      a ramp: stops of { value, color }, interpolated linearly in sRGB
//   rotate     the mesh turns about an axis, value range mapped to a degree range
//   translate  the mesh slides along an axis, value range mapped to metres
//   readout    a floating label: text, unit, decimals
//   alarm      thresholds that draw an amber or red outline
//
// The sample's quality always wins over its value. A stale or disconnected tag
// is drawn as a ghost with no colour and no alarm, because an alarm computed
// from a number the plant stopped sending is a lie the operator would act on.

export const QUALITY = Object.freeze({
	GOOD: 'good',
	STALE: 'stale',
	DISCONNECTED: 'disconnected',
	BAD: 'bad',
});

export const AXES = Object.freeze(['x', 'y', 'z']);
export const ALARM_LEVEL = Object.freeze({ NONE: 'none', AMBER: 'amber', RED: 'red' });

export const LIMITS = Object.freeze({
	bindings: 500,
	stops: 12,
	idLength: 80,
	targetLength: 200,
	tagLength: 400,
	labelLength: 60,
	unitLength: 16,
	decimalsMax: 6,
	translateMetresMax: 1000,
});

const HEX = /^#[0-9a-fA-F]{6}$/;
const ID = /^[A-Za-z0-9_.:-]+$/;

/** A finite number, or null. Strings that parse are accepted so form fields work unchanged. */
function num(value) {
	if (value === null || value === undefined || value === '') return null;
	const n = typeof value === 'number' ? value : Number(value);
	return Number.isFinite(n) ? n : null;
}

/**
 * Coerce a tag value into a number for evaluation. Booleans map to 0 and 1 so a
 * valve's open flag drives a ramp; numeric strings parse; everything else has no
 * numeric reading and returns null.
 */
export function numericValue(value) {
	if (typeof value === 'boolean') return value ? 1 : 0;
	return num(value);
}

/**
 * Validate and normalize one binding.
 *
 * @param {object} raw
 * @returns {{ ok: true, binding: object } | { ok: false, errors: string[] }}
 */
export function validateBinding(raw) {
	const errors = [];
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['A binding must be an object.'] };

	const id = typeof raw.id === 'string' ? raw.id.trim() : '';
	if (!id || id.length > LIMITS.idLength || !ID.test(id)) errors.push('id must be 1 to 80 letters, digits, dots, colons, dashes or underscores.');
	const target = typeof raw.target === 'string' ? raw.target.trim() : '';
	if (!target || target.length > LIMITS.targetLength) errors.push('target must name a mesh (1 to 200 characters).');
	const tag = typeof raw.tag === 'string' ? raw.tag.trim() : '';
	if (!tag || tag.length > LIMITS.tagLength) errors.push('tag must name a tag (1 to 400 characters).');

	const out = { id, target, tag };

	if (raw.color !== undefined && raw.color !== null) {
		const stops = Array.isArray(raw.color?.stops) ? raw.color.stops : null;
		if (!stops || stops.length < 2 || stops.length > LIMITS.stops) {
			errors.push(`color needs 2 to ${LIMITS.stops} stops.`);
		} else {
			const clean = [];
			for (const [i, s] of stops.entries()) {
				const value = num(s?.value);
				if (value === null) errors.push(`color stop ${i + 1} needs a numeric value.`);
				else if (typeof s?.color !== 'string' || !HEX.test(s.color)) errors.push(`color stop ${i + 1} needs a #rrggbb colour.`);
				else clean.push({ value, color: s.color.toLowerCase() });
			}
			for (let i = 1; i < clean.length; i++) {
				if (clean[i].value <= clean[i - 1].value) {
					errors.push('color stop values must strictly increase.');
					break;
				}
			}
			out.color = { stops: clean };
		}
	}

	if (raw.rotate !== undefined && raw.rotate !== null) {
		const r = raw.rotate;
		const inMin = num(r?.inMin);
		const inMax = num(r?.inMax);
		const degMin = num(r?.degMin);
		const degMax = num(r?.degMax);
		if (!AXES.includes(r?.axis)) errors.push('rotate.axis must be x, y or z.');
		else if (inMin === null || inMax === null || inMax <= inMin) errors.push('rotate needs inMin below inMax.');
		else if (degMin === null || degMax === null) errors.push('rotate needs degMin and degMax.');
		else out.rotate = { axis: r.axis, inMin, inMax, degMin, degMax };
	}

	if (raw.translate !== undefined && raw.translate !== null) {
		const t = raw.translate;
		const inMin = num(t?.inMin);
		const inMax = num(t?.inMax);
		const outMin = num(t?.outMin);
		const outMax = num(t?.outMax);
		if (!AXES.includes(t?.axis)) errors.push('translate.axis must be x, y or z.');
		else if (inMin === null || inMax === null || inMax <= inMin) errors.push('translate needs inMin below inMax.');
		else if (outMin === null || outMax === null) errors.push('translate needs outMin and outMax in metres.');
		else if (Math.abs(outMin) > LIMITS.translateMetresMax || Math.abs(outMax) > LIMITS.translateMetresMax) errors.push('translate distances must stay within 1000 metres.');
		else out.translate = { axis: t.axis, inMin, inMax, outMin, outMax };
	}

	if (raw.readout !== undefined && raw.readout !== null) {
		const r = raw.readout;
		const label = typeof r?.label === 'string' ? stripControl(r.label).slice(0, LIMITS.labelLength) : '';
		const unit = typeof r?.unit === 'string' ? stripControl(r.unit).slice(0, LIMITS.unitLength) : '';
		const decimals = r?.decimals === undefined ? 1 : num(r.decimals);
		if (decimals === null || !Number.isInteger(decimals) || decimals < 0 || decimals > LIMITS.decimalsMax) errors.push(`readout.decimals must be a whole number from 0 to ${LIMITS.decimalsMax}.`);
		else out.readout = { label, unit, decimals };
	}

	if (raw.alarm !== undefined && raw.alarm !== null) {
		const a = raw.alarm;
		const alarm = {};
		for (const key of ['lowRed', 'lowAmber', 'highAmber', 'highRed']) {
			if (a?.[key] === undefined || a?.[key] === null || a?.[key] === '') continue;
			const v = num(a[key]);
			if (v === null) errors.push(`alarm.${key} must be a number.`);
			else alarm[key] = v;
		}
		if (!Object.keys(alarm).length) errors.push('alarm needs at least one threshold.');
		else if (alarm.highAmber !== undefined && alarm.highRed !== undefined && alarm.highRed < alarm.highAmber) errors.push('alarm.highRed must be at or above highAmber.');
		else if (alarm.lowAmber !== undefined && alarm.lowRed !== undefined && alarm.lowRed > alarm.lowAmber) errors.push('alarm.lowRed must be at or below lowAmber.');
		else if (alarm.lowAmber !== undefined && alarm.highAmber !== undefined && alarm.lowAmber >= alarm.highAmber) errors.push('alarm.lowAmber must be below highAmber.');
		else out.alarm = alarm;
	}

	if (!out.color && !out.rotate && !out.translate && !out.readout && !out.alarm && !errors.length) {
		errors.push('A binding needs at least one effect: color, rotate, translate, readout or alarm.');
	}

	return errors.length ? { ok: false, errors } : { ok: true, binding: out };
}

/**
 * Validate a whole binding list. Ids must be unique; one tag may drive many
 * meshes, and one mesh may carry many bindings (a tank that fills AND alarms).
 *
 * @param {unknown} list
 * @returns {{ ok: true, bindings: object[] } | { ok: false, errors: string[] }}
 */
export function validateBindings(list) {
	if (!Array.isArray(list)) return { ok: false, errors: ['bindings must be an array.'] };
	if (list.length > LIMITS.bindings) return { ok: false, errors: [`A twin holds at most ${LIMITS.bindings} bindings.`] };
	const errors = [];
	const out = [];
	const seen = new Set();
	for (const [i, raw] of list.entries()) {
		const v = validateBinding(raw);
		if (!v.ok) {
			for (const e of v.errors) errors.push(`binding ${i + 1}: ${e}`);
			continue;
		}
		if (seen.has(v.binding.id)) errors.push(`binding ${i + 1}: id "${v.binding.id}" is used twice.`);
		seen.add(v.binding.id);
		out.push(v.binding);
	}
	return errors.length ? { ok: false, errors } : { ok: true, bindings: out };
}

function stripControl(s) {
	// eslint-disable-next-line no-control-regex
	return s.replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

function lerp(a, b, t) {
	return a + (b - a) * t;
}

function clamp01(t) {
	return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Linear map of `value` from [inMin, inMax] to [outMin, outMax], clamped at both ends. */
export function mapRange(value, inMin, inMax, outMin, outMax) {
	return lerp(outMin, outMax, clamp01((value - inMin) / (inMax - inMin)));
}

function parseHex(hex) {
	return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function toHex(rgb) {
	return `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
}

/** The ramp colour at `value`, clamped to the first and last stop. */
export function rampColor(stops, value) {
	if (value <= stops[0].value) return stops[0].color;
	const last = stops[stops.length - 1];
	if (value >= last.value) return last.color;
	for (let i = 1; i < stops.length; i++) {
		if (value <= stops[i].value) {
			const a = stops[i - 1];
			const b = stops[i];
			const t = (value - a.value) / (b.value - a.value);
			const ca = parseHex(a.color);
			const cb = parseHex(b.color);
			return toHex([lerp(ca[0], cb[0], t), lerp(ca[1], cb[1], t), lerp(ca[2], cb[2], t)]);
		}
	}
	return last.color;
}

/** Which alarm level a value is at. Red outranks amber; low and high are checked independently. */
export function alarmLevel(alarm, value) {
	if (!alarm || value === null) return ALARM_LEVEL.NONE;
	if ((alarm.highRed !== undefined && value >= alarm.highRed) || (alarm.lowRed !== undefined && value <= alarm.lowRed)) return ALARM_LEVEL.RED;
	if ((alarm.highAmber !== undefined && value >= alarm.highAmber) || (alarm.lowAmber !== undefined && value <= alarm.lowAmber)) return ALARM_LEVEL.AMBER;
	return ALARM_LEVEL.NONE;
}

/**
 * Evaluate one validated binding against one sample.
 *
 * @param {object} binding a result of validateBinding
 * @param {{ value: unknown, quality?: string }|null|undefined} sample
 * @returns {{ ghost: boolean, color: string|null, rotationDeg: number|null, translation: number|null, readout: string|null, alarm: 'none'|'amber'|'red' }}
 */
export function evaluateBinding(binding, sample) {
	const quality = sample?.quality || QUALITY.GOOD;
	const value = sample ? numericValue(sample.value) : null;

	if (!sample || quality !== QUALITY.GOOD) {
		const word = !sample ? 'no data' : quality === QUALITY.DISCONNECTED ? 'offline' : quality === QUALITY.STALE ? 'stale' : 'bad';
		return {
			ghost: true,
			color: null,
			rotationDeg: null,
			translation: null,
			readout: binding.readout ? `${binding.readout.label ? `${binding.readout.label}: ` : ''}${word}` : null,
			alarm: ALARM_LEVEL.NONE,
		};
	}

	let readout = null;
	if (binding.readout) {
		const shown = value === null ? String(sample.value) : value.toFixed(binding.readout.decimals);
		readout = `${binding.readout.label ? `${binding.readout.label}: ` : ''}${shown}${binding.readout.unit ? ` ${binding.readout.unit}` : ''}`;
	}

	return {
		ghost: false,
		color: binding.color && value !== null ? rampColor(binding.color.stops, value) : null,
		rotationDeg: binding.rotate && value !== null ? mapRange(value, binding.rotate.inMin, binding.rotate.inMax, binding.rotate.degMin, binding.rotate.degMax) : null,
		translation: binding.translate && value !== null ? mapRange(value, binding.translate.inMin, binding.translate.inMax, binding.translate.outMin, binding.translate.outMax) : null,
		readout,
		alarm: alarmLevel(binding.alarm, value),
	};
}

/** The worst alarm among results, for the page summary and the agent's alarm tool. */
export function worstAlarm(levels) {
	if (levels.includes(ALARM_LEVEL.RED)) return ALARM_LEVEL.RED;
	if (levels.includes(ALARM_LEVEL.AMBER)) return ALARM_LEVEL.AMBER;
	return ALARM_LEVEL.NONE;
}
