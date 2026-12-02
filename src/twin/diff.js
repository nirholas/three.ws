// Live re-import for the factory twin: compare the rows of a changed sheet
// with the rows already in the twin and describe what changed, so the person
// accepts or skips each change instead of rebuilding the twin from scratch.

const POSITION_EPS = 0.005; // metres
const COMPARED = ['name', 'type', 'rotation', 'w', 'd', 'quantity', 'rack', 'boxes', 'freq', 'step', 'cycle', 'operators', 'buffer', 'fixed'];

const same = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a === b);
const samePos = (a, b) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) < POSITION_EPS);

/**
 * Diff two item lists keyed by id.
 * @returns {{ key: string, kind: 'added'|'removed'|'moved'|'changed', before: object|null, after: object|null, fields: string[] }[]}
 */
export function diffItems(before, after) {
	const prev = new Map(before.map((i) => [i.id, i]));
	const next = new Map(after.map((i) => [i.id, i]));
	const changes = [];
	for (const [id, b] of prev) {
		const a = next.get(id);
		if (!a) {
			changes.push({ key: id, kind: 'removed', before: b, after: null, fields: [] });
			continue;
		}
		const moved = !samePos(a.x, b.x) || !samePos(a.y, b.y);
		const fields = COMPARED.filter((f) => !same(a[f], b[f]));
		if (moved && !fields.length) changes.push({ key: id, kind: 'moved', before: b, after: a, fields: ['x', 'y'] });
		else if (moved || fields.length) changes.push({ key: id, kind: 'changed', before: b, after: a, fields: moved ? ['x', 'y', ...fields] : fields });
	}
	for (const [id, a] of next) if (!prev.has(id)) changes.push({ key: id, kind: 'added', before: null, after: a, fields: [] });
	return changes;
}

/** A change as one line a person can read. */
export function describeChange(c) {
	const nm = (c.after || c.before).name;
	if (c.kind === 'added') return `${nm} is new`;
	if (c.kind === 'removed') return `${nm} was removed`;
	if (c.kind === 'moved') {
		const f = (v) => (v == null ? 'auto' : v.toFixed(2));
		return `${nm} moved from (${f(c.before.x)}, ${f(c.before.y)}) to (${f(c.after.x)}, ${f(c.after.y)}) m`;
	}
	return `${nm}: ${c.fields.filter((f) => f !== 'x' && f !== 'y').join(', ') || 'position'} changed`;
}

/**
 * Apply the accepted changes to the current items. Items the person has not
 * changed keep their object identity, so the view updates only what moved.
 * @param {object[]} current
 * @param {ReturnType<typeof diffItems>} changes
 * @param {Set<string>} accepted keys of the accepted changes
 */
export function applyChanges(current, changes, accepted) {
	const byKey = new Map(changes.filter((c) => accepted.has(c.key)).map((c) => [c.key, c]));
	const out = [];
	for (const item of current) {
		const c = byKey.get(item.id);
		if (!c) out.push(item);
		else if (c.kind !== 'removed') out.push({ ...c.after });
	}
	for (const c of byKey.values()) if (c.kind === 'added') out.push({ ...c.after });
	return out;
}
