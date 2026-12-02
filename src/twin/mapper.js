// Column mapper for the factory twin (/twin/new): guesses which spreadsheet
// column holds which machine property, normalises rows into items, and
// remembers the mapping a person corrected, per file shape.
//
// A "shape" is the sorted set of normalised header names, so the same export
// from the same system maps itself next time, whatever the sheet is called.

export const FIELDS = Object.freeze([
	{ key: 'id', label: 'ID', hint: 'A stable key, so a re-upload can tell which machine changed', re: /^(id|code|tag|asset( ?(id|no|number|tag))?|machine ?(id|no|number|code)|equipment ?(id|no|number)|ref|sku)$/ },
	{ key: 'name', label: 'Name', hint: 'What the machine is called', re: /^(name|machine|machine ?name|equipment|equipment ?name|asset ?name|description|item|station|resource|label|designation)$/ },
	{ key: 'type', label: 'Type', hint: 'saw, cnc, rack, bench...', re: /^(type|category|class|kind|machine ?type|equipment ?type|group)$/ },
	{ key: 'x', label: 'X', hint: 'Position east of the plan corner', re: /^(x|x ?(pos|position|coord|coordinate|m|mm)?|(pos|position|location|coord|coordinate) ?x|east|easting)$/ },
	{ key: 'y', label: 'Y', hint: 'Position south of the plan corner', re: /^(y|y ?(pos|position|coord|coordinate|m|mm)?|(pos|position|location|coord|coordinate) ?y|north|northing)$/ },
	{ key: 'rotation', label: 'Rotation', hint: 'Degrees', re: /^(rot|rotation|angle|orientation|heading|yaw|rot ?deg|degrees)$/ },
	{ key: 'footprint', label: 'Footprint', hint: 'One cell such as 2.4 x 1.2', re: /^(footprint|size|dimensions|dims|lxw|l ?x ?w|wxd|w ?x ?d|extent)$/ },
	{ key: 'width', label: 'Width', hint: 'Along the machine front', re: /^(w|width|length|len|l|size ?x|dim ?x)$/ },
	{ key: 'depth', label: 'Depth', hint: 'Front to back', re: /^(d|depth|breadth|b|size ?y|dim ?y)$/ },
	{ key: 'quantity', label: 'Quantity', hint: 'Identical machines in this row', re: /^(qty|quantity|count|units|number|no|n|num)$/ },
	{ key: 'rack', label: 'Rack', hint: 'yes for storage racks', re: /^(rack|is ?rack|shelving|storage|racking|shelf)$/ },
	{ key: 'boxes', label: 'Boxes', hint: 'Inventory boxes stored on the rack', re: /^(boxes|inventory|stock|bins|cartons|totes|pallets|items ?stored|box ?count)$/ },
	{ key: 'box', label: 'Box size', hint: 'L x W x H of one box', re: /^(box|box ?size|bin ?size|carton ?size|tote ?size|box ?dims)$/ },
	{ key: 'freq', label: 'Visits per shift', hint: 'How often people walk to it: pick frequency', re: /^(freq|frequency|visits|visits ?(per|\/) ?shift|picks|picks ?(per|\/) ?shift|pick ?freq|pick ?frequency|touches|trips|moves)$/ },
	{ key: 'step', label: 'Process step', hint: 'Order in the process, 1 first', re: /^(step|process ?step|seq|sequence|order|op|operation|op ?no|stage|routing)$/ },
	{ key: 'cycle', label: 'Cycle time (s)', hint: 'Seconds per part', re: /^(cycle|cycle ?time|ct|cycle ?s|cycle ?sec|takt|process ?time|time)$/ },
	{ key: 'operators', label: 'Operators', hint: 'People needed while it runs', re: /^(operators|operator|staff|labor|labour|crew|headcount|people|workers)$/ },
	{ key: 'buffer', label: 'Buffer', hint: 'Parts that wait in front of it', re: /^(buffer|queue|wip ?limit|buffer ?size|capacity|wip)$/ },
	{ key: 'fixed', label: 'Fixed', hint: 'yes: the optimizer never moves it', re: /^(fixed|locked|pinned|immovable|static)$/ },
]);

const FIELD_KEYS = FIELDS.map((f) => f.key);

/** Header to its comparison form: lower case, no unit tags, single spaces. */
export function normHeader(h) {
	return String(h ?? '')
		.toLowerCase()
		.replace(/\(.*?\)|\[.*?\]/g, ' ')
		.replace(/[_\-./\\]+/g, ' ')
		.replace(/[^a-z0-9 ]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** A unit named in a header ("X (mm)", "Width cm"), or null. */
export function headerUnit(h) {
	const s = String(h ?? '').toLowerCase();
	const m = s.match(/[(\[]\s*(mm|cm|m|metres?|meters?|ft|feet|in|inch(?:es)?)\s*[)\]]/) || s.match(/(?:^|[\s_])(mm|cm|ft|inches)\s*$/);
	if (!m) return null;
	const u = m[1];
	if (/^met/.test(u) || u === 'm') return 'm';
	if (/^f/.test(u)) return 'ft';
	if (/^in/.test(u)) return 'in';
	return u;
}

/** The sorted, normalised header set as one string: the key a mapping is remembered under. */
export function shapeKey(headers) {
	const parts = headers.map(normHeader).filter(Boolean).sort();
	let h = 5381;
	const s = parts.join('|');
	for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
	return `${parts.length}:${h.toString(36)}`;
}

const isNum = (v) => v !== '' && v != null && Number.isFinite(Number(String(v).replace(/,/g, '')));

function column(rows, i) {
	return rows.map((r) => r[i]).filter((v) => v !== '' && v != null);
}

/**
 * Guess a column for every field. Header names decide; when a header is not
 * recognised the values do (a column of 0..359 numbers beside x and y is the
 * rotation, "2.4 x 1.2" cells are a footprint).
 * @returns {{ mapping: Record<string, number|null>, confidence: Record<string, 'header'|'values'|null> }}
 */
export function guessMapping(headers, rows) {
	const mapping = Object.fromEntries(FIELD_KEYS.map((k) => [k, null]));
	const confidence = Object.fromEntries(FIELD_KEYS.map((k) => [k, null]));
	const taken = new Set();
	const norm = headers.map(normHeader);
	for (const f of FIELDS) {
		const i = norm.findIndex((h, idx) => !taken.has(idx) && h && f.re.test(h));
		if (i >= 0) {
			mapping[f.key] = i;
			confidence[f.key] = 'header';
			taken.add(i);
		}
	}
	const sample = rows.slice(0, 50);
	if (mapping.footprint == null) {
		const i = headers.findIndex((_, idx) => {
			if (taken.has(idx)) return false;
			const col = column(sample, idx);
			return col.length >= 2 && col.every((v) => parseFootprint(v));
		});
		if (i >= 0 && mapping.width == null) {
			mapping.footprint = i;
			confidence.footprint = 'values';
			taken.add(i);
		}
	}
	if (mapping.name == null) {
		const i = headers.findIndex((_, idx) => {
			if (taken.has(idx)) return false;
			const col = column(sample, idx);
			return col.length >= 2 && col.every((v) => !isNum(v)) && new Set(col.map(String)).size === col.length;
		});
		if (i >= 0) {
			mapping.name = i;
			confidence.name = 'values';
			taken.add(i);
		}
	}
	return { mapping, confidence };
}

const TRUE_RE = /^(y|yes|true|1|x|rack|shelf|racking|t)$/i;
export const truthy = (v) => TRUE_RE.test(String(v ?? '').trim());

const UNIT_M = { m: 1, mm: 0.001, cm: 0.01, ft: 0.3048, in: 0.0254 };

/** "2.4 x 1.2", "2400x1200 mm", "8' x 4'" to [a, b] in the sheet's own units, or null. */
export function parseFootprint(v) {
	if (typeof v === 'number') return null;
	const s = String(v ?? '').trim();
	const m = s.match(/^(-?[\d.,]+)\s*(?:'|ft|mm|cm|m|in|")?\s*[x×*by]+\s*(-?[\d.,]+)\s*(?:'|ft|mm|cm|m|in|")?(?:\s*[x×*]\s*[\d.,]+)?\s*(mm|cm|m|ft|in)?$/i);
	if (!m) return null;
	const a = Number(m[1].replace(/,/g, '.'));
	const b = Number(m[2].replace(/,/g, '.'));
	if (!(a > 0) || !(b > 0)) return null;
	return { a, b, unit: m[3] ? m[3].toLowerCase() : null };
}

/** "0.5x0.4x0.35" to { l, w, h } in metres (millimetres when any value exceeds 20). */
export function parseBox(v) {
	const parts = String(v ?? '')
		.toLowerCase()
		.replace(/[a-z"']+/g, ' ')
		.split(/[x×*\s]+/)
		.map((p) => Number(p.replace(',', '.')))
		.filter((n) => Number.isFinite(n) && n > 0);
	if (parts.length < 2) return null;
	const k = Math.max(...parts) > 20 ? 0.001 : 1;
	const [l, w, h] = parts.map((p) => p * k);
	return { l, w, h: h ?? Math.min(l, w) };
}

const num = (v) => {
	if (v === '' || v == null) return null;
	const n = Number(String(v).replace(/,/g, ''));
	return Number.isFinite(n) ? n : null;
};

/** Guess the length unit from the headers, then from magnitudes (a 2400 wide machine is millimetres). */
export function guessUnits(headers, mapping, rows) {
	const unitOf = (key) => (mapping[key] == null ? null : headerUnit(headers[mapping[key]]));
	const dim = unitOf('width') || unitOf('depth') || unitOf('footprint');
	const pos = unitOf('x') || unitOf('y');
	const max = (key) => Math.max(0, ...rows.map((r) => (mapping[key] == null ? 0 : Math.abs(num(r[mapping[key]]) || 0))));
	const fpMax = mapping.footprint == null ? 0 : Math.max(0, ...rows.map((r) => { const f = parseFootprint(r[mapping.footprint]); return f && !f.unit ? Math.max(f.a, f.b) : 0; }));
	const dimMax = Math.max(max('width'), max('depth'), fpMax);
	const posMax = Math.max(max('x'), max('y'));
	return {
		dims: dim || (dimMax > 60 ? 'mm' : 'm'),
		pos: pos || dim || (posMax > 400 ? 'mm' : 'm'),
	};
}

const DEFAULT_SIZE = { rack: [2.4, 0.9], default: [1.5, 1.0] };

/**
 * Turn raw rows into machine items with metre coordinates.
 * @param {string[]} headers
 * @param {any[][]} rows
 * @param {Record<string, number|null>} mapping field -> column index
 * @param {{dims:string,pos:string}} units
 * @param {{ file?: string, sheet?: string }} source
 * @returns {{ items: object[], issues: { row: number, message: string }[] }}
 */
export function normalizeRows(headers, rows, mapping, units = guessUnits(headers, mapping, rows), source = {}) {
	const get = (r, key) => (mapping[key] == null ? '' : r[mapping[key]]);
	const kd = UNIT_M[units.dims] || 1;
	const kp = UNIT_M[units.pos] || 1;
	const items = [];
	const issues = [];
	const seen = new Set();
	rows.forEach((r, idx) => {
		if (r.every((c) => c === '' || c == null)) return;
		const rowNo = idx + 2;
		const name = String(get(r, 'name') ?? '').trim();
		const rawId = String(get(r, 'id') ?? '').trim();
		if (!name && !rawId) {
			issues.push({ row: rowNo, message: 'No name or ID, so the row was skipped.' });
			return;
		}
		const type = String(get(r, 'type') ?? '').trim().toLowerCase();
		const rackCell = get(r, 'rack');
		const isRack = truthy(rackCell) || /rack|shelf|shelving|pallet/.test(type);
		let w = num(get(r, 'width'));
		let d = num(get(r, 'depth'));
		const fp = parseFootprint(get(r, 'footprint'));
		if (fp) {
			const k = fp.unit ? UNIT_M[fp.unit] || kd : kd;
			w = fp.a * k;
			d = fp.b * k;
		} else {
			w = w == null ? null : w * kd;
			d = d == null ? null : d * kd;
		}
		const fallback = isRack ? DEFAULT_SIZE.rack : DEFAULT_SIZE.default;
		if (!(w > 0) || !(d > 0)) {
			issues.push({ row: rowNo, message: `No footprint for ${name || rawId}; using ${fallback[0]} x ${fallback[1]} m.` });
			w = fallback[0];
			d = fallback[1];
		}
		const x = num(get(r, 'x'));
		const y = num(get(r, 'y'));
		const qty = Math.max(1, Math.min(200, Math.round(num(get(r, 'quantity')) ?? 1)));
		const box = parseBox(get(r, 'box'));
		const boxes = num(get(r, 'boxes'));
		let id = rawId || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
		while (seen.has(id)) id = `${id}-2`;
		seen.add(id);
		items.push({
			id,
			name: name || rawId,
			type,
			x: x == null ? null : x * kp,
			y: y == null ? null : y * kp,
			rotation: ((num(get(r, 'rotation')) ?? 0) % 360 + 360) % 360,
			w,
			d,
			quantity: qty,
			rack: isRack,
			boxes: boxes != null && boxes > 0 ? Math.round(boxes) : 0,
			box,
			freq: num(get(r, 'freq')) ?? 0,
			step: num(get(r, 'step')),
			cycle: num(get(r, 'cycle')),
			operators: num(get(r, 'operators')),
			buffer: num(get(r, 'buffer')),
			fixed: truthy(get(r, 'fixed')),
			source: { file: source.file || '', sheet: source.sheet || '', row: rowNo },
		});
	});
	return { items, issues };
}

const MEMORY_PREFIX = 'twin.mapping.';

/** Remember a corrected mapping for this shape. `store` is any localStorage-like object. */
export function rememberMapping(store, headers, mapping, units) {
	try {
		store?.setItem(MEMORY_PREFIX + shapeKey(headers), JSON.stringify({ mapping, units }));
		return true;
	} catch {
		return false;
	}
}

/** The mapping remembered for this shape, or null (also when its columns no longer fit). */
export function recallMapping(store, headers) {
	try {
		const raw = store?.getItem(MEMORY_PREFIX + shapeKey(headers));
		if (!raw) return null;
		const { mapping, units } = JSON.parse(raw);
		for (const v of Object.values(mapping)) if (v != null && (!Number.isInteger(v) || v < 0 || v >= headers.length)) return null;
		return { mapping, units };
	} catch {
		return null;
	}
}
