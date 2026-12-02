// Catalog match for a machine row: strict on purpose. A wrong 3D model on a
// machine is worse than a labelled block, so a catalog object is accepted only
// when its title or tags carry every meaningful word of the machine's name.
// Everything else stays pending for Forge or the person's own GLB.

const STOP = new Set(['the', 'and', 'for', 'machine', 'unit', 'station', 'line', 'new', 'old', 'big', 'small']);
export const words = (s) => String(s).toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3 && !STOP.has(w));

/** The first catalog item that covers every word of `name`, or null. */
export function strictMatch(name, items) {
	const need = words(name);
	if (!need.length) return null;
	for (const it of items) {
		const hay = new Set(words(`${it.title} ${(it.tags || []).join(' ')}`));
		if (need.every((w) => hay.has(w) || hay.has(w.replace(/s$/, '')))) return it;
	}
	return null;
}
