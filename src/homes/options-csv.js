// ERP CSV export -> options file (src/homes/rules.js), for the builder's
// scheduled ingest (api/homes.js ?action=ingest) and the publish CLI
// (scripts/homes.mjs). Pure and isomorphic, no dependencies.
//
// One row per option. Header row required; column order is free. Lines that
// start with "#" before the header carry file-level values:
//
//   #version=2026-12-01
//   #currency=USD
//   #base_price=318000
//   group,group_label,kind,select,default,option,label,price,description,plans,requires,excludes,only_with,effect_type,effect_target,effect_color,effect_roughness,effect_metalness,effect_metres,effect_style,effect_pitch,effect_name
//
// `group`, `option` and `price` are required per row. Group columns (label,
// kind, select, default) are read from the first row of each group. Rule and
// plan columns hold option or plan ids separated by "|". `default` marks the
// default option on a row (1, true, yes, x), so several rows of a "many"
// group can each carry it. Any `effect_*` column makes that row's effect.

import { validateOptions, OptionsError } from './rules.js';

/** Split RFC 4180 CSV text into rows of cells. Handles quotes, escaped quotes and CRLF. */
export function parseCsv(textIn) {
	const text = String(textIn).replace(/^\ufeff/, '');
	const rows = [];
	let row = [];
	let cell = '';
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quoted) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					cell += '"';
					i++;
				} else quoted = false;
			} else cell += ch;
		} else if (ch === '"' && cell === '') quoted = true;
		else if (ch === ',') {
			row.push(cell);
			cell = '';
		} else if (ch === '\n' || ch === '\r') {
			if (ch === '\r' && text[i + 1] === '\n') i++;
			row.push(cell);
			cell = '';
			if (row.some((c) => c.trim() !== '')) rows.push(row);
			row = [];
		} else cell += ch;
	}
	if (quoted) throw new OptionsError('The CSV has an unclosed quote.');
	row.push(cell);
	if (row.some((c) => c.trim() !== '')) rows.push(row);
	return rows;
}

const list = (v) => String(v ?? '').split('|').map((s) => s.trim()).filter(Boolean);
const truthy = (v) => /^(1|true|yes|y|x)$/i.test(String(v ?? '').trim());
const num = (v) => (String(v ?? '').trim() === '' ? undefined : Number(String(v).replace(/[$,\s]/g, '')));

function effectOf(r, id) {
	const type = (r.effect_type || '').trim();
	if (!type) {
		const stray = Object.keys(r).find((k) => k.startsWith('effect_') && String(r[k]).trim() !== '');
		if (stray) throw new OptionsError(`Option "${id}" sets ${stray} without effect_type.`);
		return null;
	}
	if (type === 'material') return { type, target: r.effect_target?.trim(), color: r.effect_color?.trim(), roughness: num(r.effect_roughness), metalness: num(r.effect_metalness) };
	if (type === 'ceiling_height') return { type, metres: num(r.effect_metres) };
	if (type === 'roof') return { type, style: r.effect_style?.trim(), pitch: num(r.effect_pitch) };
	if (type === 'facade') return { type, style: r.effect_style?.trim() };
	if (type === 'flag') return { type, name: r.effect_name?.trim() };
	return { type };
}

/**
 * Parse an ERP export into a validated options file. `base` supplies the
 * file-level values the CSV does not state (an existing options file, so a
 * price-only export keeps the version scheme and base price).
 */
export function csvToOptions(csv, { base = null } = {}) {
	const rows = parseCsv(String(csv).split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n'));
	const meta = {};
	for (const line of String(csv).split(/\r?\n/)) {
		const m = /^\s*#\s*([a-z_]+)\s*=\s*(.*?)\s*$/.exec(line);
		if (m) meta[m[1]] = m[2];
	}
	if (rows.length < 2) throw new OptionsError('The CSV needs a header row and at least one option row.');
	const header = rows[0].map((h) => h.trim().toLowerCase());
	for (const need of ['group', 'option', 'price']) if (!header.includes(need)) throw new OptionsError(`The CSV needs a "${need}" column.`);
	const groups = new Map();
	rows.slice(1).forEach((cells, n) => {
		const r = {};
		header.forEach((h, i) => (r[h] = cells[i] ?? ''));
		const gid = r.group.trim();
		const oid = r.option.trim();
		if (!gid || !oid) throw new OptionsError(`CSV row ${n + 2} needs a group and an option.`);
		if (!groups.has(gid)) {
			groups.set(gid, {
				id: gid,
				label: r.group_label?.trim() || gid,
				kind: r.kind?.trim() || 'material',
				select: r.select?.trim() || 'one',
				options: [],
				defaults: [],
			});
		}
		const g = groups.get(gid);
		const price = num(r.price);
		if (price === undefined || !Number.isFinite(price)) throw new OptionsError(`CSV row ${n + 2} (${oid}) has no valid price.`);
		const option = { id: oid, label: r.label?.trim() || oid, description: r.description?.trim() || '', price };
		const plans = list(r.plans);
		if (plans.length) option.plans = plans;
		for (const k of ['requires', 'excludes', 'only_with']) {
			const v = list(r[k]);
			if (v.length) option[k] = v;
		}
		const effect = effectOf(r, oid);
		if (effect) option.effect = effect;
		g.options.push(option);
		if (truthy(r.default)) g.defaults.push(oid);
	});
	const out = {
		v: 1,
		version: meta.version || base?.version,
		currency: meta.currency || base?.currency || 'USD',
		base_price: meta.base_price != null ? Number(meta.base_price) : base?.base_price,
		plans: base?.plans || undefined,
		groups: [...groups.values()].map((g) => {
			const { defaults, ...rest } = g;
			if (g.select === 'many') return { ...rest, defaults };
			if (defaults.length > 1) throw new OptionsError(`Group "${g.id}" picks one but marks ${defaults.length} defaults.`);
			return { ...rest, default: defaults[0] };
		}),
	};
	return validateOptions(out);
}
