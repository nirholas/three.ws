// Reading, writing and checking parameters against a schema. A control is
// { key, label, type, ... } with type 'range' (min, max, step), 'select'
// (options), 'color' (#rrggbb) or 'bool'. A key like 'branches.0' reaches into
// an array.

const HEX = /^#[0-9a-f]{6}$/i;

/** Reads a schema key ('height' or 'branches.0') from params. */
export function getParam(params, key) {
	let v = params;
	for (const part of key.split('.')) v = v == null ? undefined : v[part];
	return v;
}

/** Writes a schema key into a copy; `params` itself is not changed. */
export function setParam(params, key, value) {
	const [head, index] = key.split('.');
	if (index === undefined) return { ...params, [head]: value };
	const list = Array.isArray(params[head]) ? [...params[head]] : [];
	list[Number(index)] = value;
	return { ...params, [head]: list };
}

/** A deep copy of params, safe to edit. */
export function cloneParams(params) {
	return JSON.parse(JSON.stringify(params));
}

function snap(v, ctrl) {
	const lo = Number(ctrl.min);
	const hi = Number(ctrl.max);
	const step = Number(ctrl.step) || 0;
	const x = Math.min(hi, Math.max(lo, v));
	if (!(step > 0)) return x;
	// Undo float drift (0.1 * 3 = 0.30000000000000004) to the step's precision.
	const decimals = Math.min(6, Math.max(0, Math.ceil(-Math.log10(step)) + 1));
	return Number(Math.min(hi, lo + Math.round((x - lo) / step) * step).toFixed(decimals));
}

/**
 * The value `ctrl` accepts for `v`, or undefined when it is not acceptable
 * (wrong type, unknown option, malformed colour). Numbers outside a range are
 * clamped and snapped to the step.
 */
export function acceptValue(ctrl, v) {
	switch (ctrl.type) {
		case 'range':
			return typeof v === 'number' && Number.isFinite(v) ? snap(v, ctrl) : undefined;
		case 'select':
			return ctrl.options.some((o) => o.id === v) ? v : undefined;
		case 'color':
			if (ctrl.optional && v === '') return v;
			return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : undefined;
		case 'bool':
			return typeof v === 'boolean' ? v : undefined;
		default:
			return undefined;
	}
}

/**
 * `base` with every value from `incoming` that the schema accepts. Use it on
 * parameters from a file, a link or a user before building anything: values the
 * schema does not know are ignored, the others are kept within their limits.
 */
export function applySchema(base, incoming, schema) {
	let params = cloneParams(base);
	if (!incoming || typeof incoming !== 'object') return params;
	for (const ctrl of schema) {
		const v = acceptValue(ctrl, getParam(incoming, ctrl.key));
		if (v !== undefined) params = setParam(params, ctrl.key, v);
	}
	return params;
}
