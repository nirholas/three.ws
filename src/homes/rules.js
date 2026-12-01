// Home configurator rules: one pure module, no DOM, no network, no Node APIs.
//
// The buyer page (src/homes-page.js) and the server (api/homes.js) import this
// same file, so a price the buyer sees is a price the server will honor: the
// server re-runs `verifyQuote` on whatever configuration it is sent and rejects
// a tampered one.
//
// An options file (version 1):
//
//   { v: 1, version: '2026-12-01', currency: 'USD', base_price: 389000,
//     plans: ['larkspur'],            // optional: plans this file prices
//     groups: [{
//       id, label, kind: 'material'|'structural'|'package', select: 'one'|'many',
//       required?: boolean, default?: optionId,        // select 'one' only
//       options: [{ id, label, description?, price, plans?: [planId],
//                   requires?: [optionId], excludes?: [optionId], only_with?: [optionId],
//                   effect?: {...} }] }] }
//
// Rule meanings, evaluated against the whole selection:
//   requires   every listed option must be selected
//   excludes   none of the listed options may be selected
//   only_with  at least one of the listed options must be selected
//   plans      the option is offered only on those plans (absent: every plan)
//
// A selection is `{ [groupId]: optionId | optionId[] }`. Money is computed in
// integer cents, so totals never drift.

export const OPTIONS_VERSION = 1;
export const LIMITS = Object.freeze({ groups: 40, options: 400, label: 80, description: 400, ruleRefs: 24 });

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const KINDS = ['material', 'structural', 'package'];

/** An options file that fails validation, with a message a builder can act on. */
export class OptionsError extends Error {
	constructor(message) {
		super(message);
		this.name = 'OptionsError';
		this.code = 'invalid_options';
		this.status = 400;
	}
}

/** A configuration the server will not honor, with the reasons per option. */
export class QuoteError extends Error {
	constructor(code, message, details = {}) {
		super(message);
		this.name = 'QuoteError';
		this.code = code;
		this.status = code === 'price_mismatch' || code === 'stale_options' ? 409 : 422;
		this.details = details;
	}
}

const cents = (v) => Math.round(Number(v) * 100);
const money = (c) => c / 100;

function text(v, max) {
	return String(v ?? '')
		.replace(/[\u0000-\u001f\u007f<>]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, max);
}

function refs(list, what, ownerId) {
	if (list == null) return [];
	if (!Array.isArray(list)) throw new OptionsError(`${what} of "${ownerId}" must be a list of option ids.`);
	if (list.length > LIMITS.ruleRefs) throw new OptionsError(`${what} of "${ownerId}" lists more than ${LIMITS.ruleRefs} options.`);
	return [...new Set(list.map((r) => String(r)))];
}

function price(v, what) {
	const n = Number(v ?? 0);
	if (!Number.isFinite(n) || Math.abs(n) > 1e9) throw new OptionsError(`${what} needs a price between -1,000,000,000 and 1,000,000,000.`);
	return money(cents(n));
}

/**
 * Normalise an untrusted options file (an upload, a request body, an ERP
 * export) or throw OptionsError. Checks every rule reference, that the default
 * selection satisfies the rules, and that no option is impossible to select.
 */
export function validateOptions(input) {
	if (!input || typeof input !== 'object' || Array.isArray(input)) throw new OptionsError('The options file must be an object.');
	if (Number(input.v) !== OPTIONS_VERSION) throw new OptionsError(`The options file must declare "v": ${OPTIONS_VERSION}.`);
	const version = text(input.version, 40);
	if (!version) throw new OptionsError('The options file needs a "version" (a date or label that changes whenever prices do).');
	const currency = String(input.currency || 'USD').toUpperCase();
	if (!/^[A-Z]{3}$/.test(currency)) throw new OptionsError('"currency" must be a three-letter code such as USD.');
	const base = price(input.base_price, '"base_price"');
	if (base < 0) throw new OptionsError('"base_price" cannot be negative.');
	if (!Array.isArray(input.groups) || !input.groups.length) throw new OptionsError('The options file needs at least one group.');
	if (input.groups.length > LIMITS.groups) throw new OptionsError(`At most ${LIMITS.groups} option groups are supported.`);

	const seen = new Set();
	const uniq = (id, what) => {
		if (!ID_RE.test(String(id))) throw new OptionsError(`${what} id "${id}" must be lowercase letters, digits, "-" or "_" (1 to 48 characters).`);
		if (seen.has(id)) throw new OptionsError(`The id "${id}" is used twice. Group and option ids are unique across the file.`);
		seen.add(id);
		return id;
	};

	let optionCount = 0;
	const groups = input.groups.map((g) => {
		const gid = uniq(String(g?.id), 'Group');
		const kind = g.kind == null ? 'material' : g.kind;
		if (!KINDS.includes(kind)) throw new OptionsError(`Group "${gid}" kind must be one of ${KINDS.join(', ')}.`);
		const select = g.select == null ? 'one' : g.select;
		if (select !== 'one' && select !== 'many') throw new OptionsError(`Group "${gid}" select must be "one" or "many".`);
		if (!Array.isArray(g.options) || !g.options.length) throw new OptionsError(`Group "${gid}" has no options.`);
		const options = g.options.map((o) => {
			optionCount++;
			const id = uniq(String(o?.id), 'Option');
			const effect = o.effect == null ? null : validateEffect(o.effect, id);
			const plans = o.plans == null ? null : refs(o.plans, 'plans', id);
			return {
				id,
				label: text(o.label, LIMITS.label) || id,
				description: text(o.description, LIMITS.description),
				price: price(o.price, `Option "${id}"`),
				plans,
				requires: refs(o.requires, 'requires', id),
				excludes: refs(o.excludes, 'excludes', id),
				only_with: refs(o.only_with, 'only_with', id),
				effect,
			};
		});
		const required = select === 'one' ? g.required !== false : false;
		let def = null;
		if (select === 'one') {
			def = g.default == null ? (required ? options[0].id : null) : String(g.default);
			if (def !== null && !options.some((o) => o.id === def)) throw new OptionsError(`Group "${gid}" default "${def}" is not one of its options.`);
		} else if (g.default != null) {
			throw new OptionsError(`Group "${gid}" selects many, so it takes "defaults" (a list), not "default".`);
		}
		const defaults = select === 'many' ? refs(g.defaults, 'defaults', gid) : [];
		for (const d of defaults) if (!options.some((o) => o.id === d)) throw new OptionsError(`Group "${gid}" default "${d}" is not one of its options.`);
		return { id: gid, label: text(g.label, LIMITS.label) || gid, description: text(g.description, LIMITS.description), kind, select, required, default: def, defaults, options };
	});
	if (optionCount > LIMITS.options) throw new OptionsError(`At most ${LIMITS.options} options are supported.`);

	const byId = new Map();
	for (const g of groups) for (const o of g.options) byId.set(o.id, { option: o, group: g });
	for (const { option: o, group: g } of byId.values()) {
		for (const kind of ['requires', 'excludes', 'only_with']) {
			for (const ref of o[kind]) {
				const other = byId.get(ref);
				if (!other) throw new OptionsError(`Option "${o.id}" ${kind} "${ref}", which is not an option in this file.`);
				if (ref === o.id) throw new OptionsError(`Option "${o.id}" cannot ${kind} itself.`);
				if (kind !== 'excludes' && other.group.select === 'one' && other.group.id === g.id)
					throw new OptionsError(`Option "${o.id}" ${kind} "${ref}" from its own pick-one group "${g.id}", so it could never be selected.`);
			}
		}
		const clash = o.requires.find((r) => o.excludes.includes(r));
		if (clash) throw new OptionsError(`Option "${o.id}" both requires and excludes "${clash}".`);
		const blockedByRequired = o.requires.find((r) => byId.get(r).option.excludes.includes(o.id));
		if (blockedByRequired) throw new OptionsError(`Option "${o.id}" requires "${blockedByRequired}", which excludes it back, so it could never be selected.`);
	}

	const file = { v: OPTIONS_VERSION, version, currency, base_price: base, plans: input.plans == null ? null : refs(input.plans, 'plans', 'file'), groups };
	const plans = file.plans || [null];
	for (const plan of plans) {
		const sel = defaultSelection(file);
		const problems = checkSelection(file, sel, { plan });
		if (problems.length) throw new OptionsError(`The default selection breaks a rule: ${problems[0].message}`);
	}
	return file;
}

const EFFECT_TYPES = ['material', 'ceiling_height', 'roof', 'facade', 'flag'];
const SURFACES = ['floors', 'walls', 'cabinets', 'counters', 'fixtures', 'facade', 'roof', 'ceilings', 'trim'];
const ROOF_STYLES = ['gable', 'hip', 'flat'];
const FACADE_STYLES = ['modern', 'traditional', 'craftsman'];

/** A geometry or material effect, checked so the page can apply it without guarding. */
export function validateEffect(e, ownerId) {
	if (!e || typeof e !== 'object' || !EFFECT_TYPES.includes(e.type)) throw new OptionsError(`Option "${ownerId}" effect.type must be one of ${EFFECT_TYPES.join(', ')}.`);
	if (e.type === 'material') {
		const target = String(e.target || '');
		const [surface, kind] = target.split(':');
		if (!SURFACES.includes(surface)) throw new OptionsError(`Option "${ownerId}" effect.target must start with one of ${SURFACES.join(', ')}.`);
		if (kind !== undefined && !/^[a-z]+$/.test(kind)) throw new OptionsError(`Option "${ownerId}" effect.target "${target}" has a bad room kind.`);
		if (!/^#[0-9a-fA-F]{6}$/.test(String(e.color))) throw new OptionsError(`Option "${ownerId}" effect.color must be a hex colour such as #b98a5e.`);
		const num = (k, lo, hi) => {
			if (e[k] == null) return undefined;
			const n = Number(e[k]);
			if (!(n >= lo && n <= hi)) throw new OptionsError(`Option "${ownerId}" effect.${k} must be between ${lo} and ${hi}.`);
			return n;
		};
		return { type: 'material', target, color: String(e.color).toLowerCase(), roughness: num('roughness', 0, 1), metalness: num('metalness', 0, 1) };
	}
	if (e.type === 'ceiling_height') {
		const m = Number(e.metres);
		if (!(m >= 2.2 && m <= 5)) throw new OptionsError(`Option "${ownerId}" effect.metres must be between 2.2 and 5.`);
		return { type: 'ceiling_height', metres: m };
	}
	if (e.type === 'roof') {
		if (!ROOF_STYLES.includes(e.style)) throw new OptionsError(`Option "${ownerId}" effect.style must be one of ${ROOF_STYLES.join(', ')}.`);
		const pitch = e.pitch == null ? 28 : Number(e.pitch);
		if (!(pitch >= 5 && pitch <= 60)) throw new OptionsError(`Option "${ownerId}" effect.pitch must be 5 to 60 degrees.`);
		return { type: 'roof', style: e.style, pitch };
	}
	if (e.type === 'facade') {
		if (!FACADE_STYLES.includes(e.style)) throw new OptionsError(`Option "${ownerId}" effect.style must be one of ${FACADE_STYLES.join(', ')}.`);
		return { type: 'facade', style: e.style };
	}
	const name = String(e.name || '');
	if (!/^[a-z][a-z0-9_]{0,31}$/.test(name)) throw new OptionsError(`Option "${ownerId}" flag effect needs a lowercase name.`);
	return { type: 'flag', name };
}

function indexOptions(file) {
	const map = new Map();
	for (const g of file.groups) for (const o of g.options) map.set(o.id, { option: o, group: g });
	return map;
}

/** The selection a buyer starts from. */
export function defaultSelection(file) {
	const sel = {};
	for (const g of file.groups) sel[g.id] = g.select === 'many' ? [...g.defaults] : g.default;
	return sel;
}

/** The selection as one set of option ids. */
export function selectedIds(file, selection) {
	const ids = new Set();
	for (const g of file.groups) {
		const v = selection?.[g.id];
		if (g.select === 'many') for (const id of Array.isArray(v) ? v : []) ids.add(id);
		else if (typeof v === 'string' && v) ids.add(v);
	}
	return ids;
}

/** Offered on this plan? */
export function offeredOnPlan(option, plan) {
	return plan == null || !option.plans || option.plans.includes(plan);
}

const labelOf = (index, id) => index.get(id)?.option.label || id;

/** Rule violations for one option against a set of selected ids. */
function violations(file, index, option, ids, plan) {
	const out = [];
	const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
	if (!offeredOnPlan(option, plan)) out.push({ option: option.id, rule: 'plans', other: null, message: `${option.label} is not offered on this plan.` });
	for (const r of option.requires)
		if (!ids.has(r)) out.push({ option: option.id, rule: 'requires', other: r, message: `Requires ${lower(labelOf(index, r))}.` });
	for (const r of option.excludes)
		if (ids.has(r)) out.push({ option: option.id, rule: 'excludes', other: r, message: `Not available with ${lower(labelOf(index, r))}.` });
	// Exclusion is mutual: a selected option that excludes this one blocks it too.
	for (const id of ids) {
		if (id === option.id || option.excludes.includes(id)) continue;
		if (index.get(id).option.excludes.includes(option.id)) out.push({ option: option.id, rule: 'excludes', other: id, message: `Not available with ${lower(labelOf(index, id))}.` });
	}
	if (option.only_with.length && !option.only_with.some((r) => ids.has(r))) {
		const names = option.only_with.map((r) => lower(labelOf(index, r)));
		out.push({ option: option.id, rule: 'only_with', other: option.only_with[0], message: `Only available with ${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}` : names[0]}.` });
	}
	return out;
}

/**
 * Every problem with a selection: unknown ids, wrong cardinality, a required
 * group left empty, and every broken rule.
 */
export function checkSelection(file, selection, { plan = null } = {}) {
	const index = indexOptions(file);
	const problems = [];
	for (const g of file.groups) {
		const v = selection?.[g.id];
		if (g.select === 'one') {
			if (Array.isArray(v)) problems.push({ option: null, group: g.id, rule: 'cardinality', other: null, message: `${g.label} takes one choice.` });
			else if (v == null || v === '') {
				if (g.required) problems.push({ option: null, group: g.id, rule: 'required', other: null, message: `Choose a ${g.label.toLowerCase()} option.` });
			} else if (!g.options.some((o) => o.id === v)) problems.push({ option: String(v), group: g.id, rule: 'unknown', other: null, message: `"${v}" is not a ${g.label.toLowerCase()} option.` });
		} else {
			const list = v == null ? [] : v;
			if (!Array.isArray(list)) problems.push({ option: null, group: g.id, rule: 'cardinality', other: null, message: `${g.label} takes a list of choices.` });
			else {
				if (new Set(list).size !== list.length) problems.push({ option: null, group: g.id, rule: 'duplicate', other: null, message: `${g.label} lists an option twice.` });
				for (const id of list) if (!g.options.some((o) => o.id === id)) problems.push({ option: String(id), group: g.id, rule: 'unknown', other: null, message: `"${id}" is not a ${g.label.toLowerCase()} option.` });
			}
		}
	}
	if (problems.length) return problems;
	const ids = selectedIds(file, selection);
	for (const id of ids) problems.push(...violations(file, index, index.get(id).option, ids, plan));
	return problems;
}

/**
 * What the picker shows for each option under the current selection:
 * { [optionId]: { selected, available, reasons[] } }. An unselected option is
 * unavailable when choosing it (replacing its pick-one group's choice) would
 * break one of its own rules; reasons are sentences for the buyer.
 */
export function availability(file, selection, { plan = null } = {}) {
	const index = indexOptions(file);
	const current = selectedIds(file, selection);
	const out = {};
	for (const g of file.groups) {
		for (const o of g.options) {
			const selected = current.has(o.id);
			const trial = new Set(current);
			if (g.select === 'one') for (const other of g.options) trial.delete(other.id);
			trial.add(o.id);
			const reasons = violations(file, index, o, trial, plan).map((v) => v.message);
			out[o.id] = { selected, available: reasons.length === 0, reasons };
		}
	}
	return out;
}

/**
 * Apply one buyer choice. Selecting an option that breaks its own rules is
 * refused with reasons. Otherwise the choice lands and any other selected
 * option it invalidates is removed (a pick-one group falls back to its default
 * when that is still valid), reported in `dropped` so the page can say so.
 * `optionId: null` clears an optional group; `many` groups toggle via `on`.
 *
 * @returns {{ ok: boolean, selection: object, dropped: {option:string,label:string,reason:string}[], reasons: string[] }}
 */
export function applyChoice(file, selection, groupId, optionId, { plan = null, on = true } = {}) {
	const index = indexOptions(file);
	const group = file.groups.find((g) => g.id === groupId);
	if (!group) return { ok: false, selection, dropped: [], reasons: [`There is no option group "${groupId}".`] };
	const next = structuredClone(selection);
	if (group.select === 'one') {
		if (optionId === null) {
			if (group.required) return { ok: false, selection, dropped: [], reasons: [`${group.label} needs a choice.`] };
			next[groupId] = null;
		} else {
			if (!group.options.some((o) => o.id === optionId)) return { ok: false, selection, dropped: [], reasons: [`"${optionId}" is not a ${group.label.toLowerCase()} option.`] };
			next[groupId] = optionId;
		}
	} else {
		const list = new Set(Array.isArray(next[groupId]) ? next[groupId] : []);
		if (!group.options.some((o) => o.id === optionId)) return { ok: false, selection, dropped: [], reasons: [`"${optionId}" is not a ${group.label.toLowerCase()} option.`] };
		if (on) list.add(optionId);
		else list.delete(optionId);
		next[groupId] = group.options.map((o) => o.id).filter((id) => list.has(id));
	}
	if (optionId !== null && (group.select === 'one' || on)) {
		const ids = selectedIds(file, next);
		const own = violations(file, index, index.get(optionId).option, ids, plan);
		if (own.length) return { ok: false, selection, dropped: [], reasons: own.map((v) => v.message) };
	}
	const dropped = [];
	const protectedId = optionId !== null && (group.select === 'one' || on) ? optionId : null;
	// Removing one option can invalidate another, so repeat until stable. Each
	// pass removes at least one option or ends, so it is bounded by the option count.
	for (let pass = 0; pass < index.size + 1; pass++) {
		const ids = selectedIds(file, next);
		let changed = false;
		for (const id of ids) {
			if (id === protectedId) continue;
			const { option, group: g } = index.get(id);
			const bad = violations(file, index, option, ids, plan);
			if (!bad.length) continue;
			dropped.push({ option: id, label: option.label, reason: bad[0].message });
			if (g.select === 'many') next[g.id] = next[g.id].filter((x) => x !== id);
			else next[g.id] = null;
			changed = true;
			break;
		}
		if (!changed) break;
	}
	for (const g of file.groups) {
		if (g.select === 'one' && g.required && !next[g.id]) {
			const ids = selectedIds(file, next);
			const fallback = [g.default, ...g.options.map((o) => o.id)].filter(Boolean).find((id) => {
				const o = index.get(id).option;
				const trial = new Set(ids);
				trial.add(id);
				return violations(file, index, o, trial, plan).length === 0;
			});
			if (fallback) next[g.id] = fallback;
		}
	}
	return { ok: true, selection: next, dropped, reasons: [] };
}

/**
 * Itemised price for a selection: { currency, base, lines[], total }. Does not
 * validate; call `checkSelection` first (or `verifyQuote`, which does both).
 */
export function priceSelection(file, selection) {
	const index = indexOptions(file);
	const lines = [];
	let total = cents(file.base_price);
	for (const id of selectedIds(file, selection)) {
		const { option, group } = index.get(id);
		total += cents(option.price);
		lines.push({ group: group.id, group_label: group.label, option: id, label: option.label, price: option.price });
	}
	const order = new Map(file.groups.map((g, i) => [g.id, i]));
	lines.sort((a, b) => order.get(a.group) - order.get(b.group));
	return { currency: file.currency, base: file.base_price, lines, total: money(total) };
}

/**
 * The server's gate. Throws QuoteError when the configuration is invalid
 * (422, with reasons), was priced against other options than the server holds
 * (409 stale_options), or claims a total other than the one computed here
 * (409 price_mismatch). Otherwise returns the authoritative itemised quote.
 */
export function verifyQuote(file, selection, { plan = null, claimedTotal = null, claimedVersion = null } = {}) {
	const problems = checkSelection(file, selection, { plan });
	if (problems.length) throw new QuoteError('invalid_selection', problems[0].message, { problems });
	if (claimedVersion != null && claimedVersion !== file.version)
		throw new QuoteError('stale_options', 'The builder updated these options since you loaded the page. Reload to see the current prices.', { version: file.version });
	const quote = priceSelection(file, selection);
	if (claimedTotal != null && cents(claimedTotal) !== cents(quote.total))
		throw new QuoteError('price_mismatch', `That configuration prices at ${quote.total} ${quote.currency}, not ${claimedTotal}.`, { total: quote.total });
	return { ...quote, version: file.version };
}

/**
 * Keep only what the file knows about a selection from outside (a share link,
 * a request body): unknown groups and options are dropped, missing groups take
 * their defaults. It never throws; run `checkSelection` for the verdict.
 */
export function normalizeSelection(file, input) {
	const base = defaultSelection(file);
	const src = input && typeof input === 'object' ? input : {};
	for (const g of file.groups) {
		if (!(g.id in src)) continue;
		const v = src[g.id];
		if (g.select === 'many') base[g.id] = Array.isArray(v) ? v.filter((id) => g.options.some((o) => o.id === id)) : base[g.id];
		else if (v === null) base[g.id] = g.required ? base[g.id] : null;
		else if (typeof v === 'string' && g.options.some((o) => o.id === v)) base[g.id] = v;
	}
	return base;
}

/** A compact, URL-safe code for a selection: `group~opt~opt.group~opt`. */
export function encodeSelection(file, selection) {
	return file.groups
		.map((g) => {
			const v = selection?.[g.id];
			const list = g.select === 'many' ? (Array.isArray(v) ? v : []) : v ? [v] : [];
			return [g.id, ...list].join('~');
		})
		.join('.');
}

/** Inverse of `encodeSelection`; unknown parts are ignored. */
export function decodeSelection(file, code) {
	const input = {};
	for (const part of String(code || '').split('.')) {
		const [gid, ...ids] = part.split('~');
		const g = file.groups.find((x) => x.id === gid);
		if (!g) continue;
		input[gid] = g.select === 'many' ? ids.filter(Boolean) : ids[0] || null;
	}
	return normalizeSelection(file, input);
}

/**
 * The effects of the selected options, in group order, for the 3D page to
 * apply: [{ option, group, effect }].
 */
export function activeEffects(file, selection) {
	const ids = selectedIds(file, selection);
	const out = [];
	for (const g of file.groups) for (const o of g.options) if (ids.has(o.id) && o.effect) out.push({ option: o.id, group: g.id, effect: o.effect });
	return out;
}

/** The options file reduced to facts for the plan-question agent. */
export function describeOptions(file, { plan = null } = {}) {
	const index = indexOptions(file);
	const name = (id) => labelOf(index, id);
	const lines = [`Base price ${file.base_price} ${file.currency}. Prices current as of ${file.version}.`];
	for (const g of file.groups) {
		lines.push(`${g.label} (${g.kind}, choose ${g.select === 'one' ? 'one' : 'any'}):`);
		for (const o of g.options) {
			if (!offeredOnPlan(o, plan)) continue;
			const rules = [];
			if (o.requires.length) rules.push(`requires ${o.requires.map(name).join(' and ')}`);
			if (o.excludes.length) rules.push(`not with ${o.excludes.map(name).join(' or ')}`);
			if (o.only_with.length) rules.push(`only with ${o.only_with.map(name).join(' or ')}`);
			const isDefault = g.select === 'one' ? g.default === o.id : g.defaults.includes(o.id);
			lines.push(`- ${o.label}: ${o.price >= 0 ? '+' : '-'}${Math.abs(o.price)} ${file.currency}${isDefault ? ', included by default' : ''}${rules.length ? `, ${rules.join(', ')}` : ''}${o.description ? `. ${o.description}` : ''}`);
		}
	}
	return lines.join('\n');
}
