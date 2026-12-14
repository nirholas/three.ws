// Undo and redo for the design workspaces (Plants, Models, Buildings,
// Materials). Workspaces replace `ctx.state.current[ws].entry` with a new
// object on every edit, so the history watches entry identity from the frame
// loop and needs no hooks inside the workspaces:
//
//   a new `current[ws]` object   a different design was opened: new history
//   a new `entry` object          an edit; a burst of edits (one slider drag,
//                                 one typed name) becomes a single step
//
// Only what the user designs is restored (name, params, seed). The entry's
// id and the saved flag stay as they are, so undoing after a save keeps the
// library link, and a save (which swaps the entry for the stored copy)
// records nothing because its design is unchanged.

const DESIGN_KEYS = ['name', 'params', 'seed'];

/** The designed part of an entry, for comparison and restore. */
export function designOf(entry) {
	return { name: entry?.name, params: entry?.params, seed: entry?.seed };
}

// Long strings (photo leaves, embedded images) compare by length and tail:
// re-serialising a 300 KB data URL on every slider tick would cost more than
// the edit itself, and two different photos never share both.
const replacer = (_k, v) => (typeof v === 'string' && v.length > 256 ? `${v.length}:${v.slice(-96)}` : v);

export function fingerprint(entry) {
	return JSON.stringify(designOf(entry), replacer);
}

export class DesignHistory {
	constructor({ limit = 100, coalesceMs = 650 } = {}) {
		this.limit = limit;
		this.coalesceMs = coalesceMs;
		this.slots = new Map();
	}

	slot(ws) {
		let s = this.slots.get(ws);
		if (!s) {
			s = { doc: null, entry: null, print: '', pending: null, undo: [], redo: [] };
			this.slots.set(ws, s);
		}
		return s;
	}

	/**
	 * Called every frame with the workspace's current document. Returns true
	 * when the undo or redo availability may have changed.
	 */
	observe(ws, doc, now) {
		const s = this.slot(ws);
		if (doc !== s.doc) {
			s.doc = doc;
			s.entry = doc?.entry || null;
			s.print = doc?.entry ? fingerprint(doc.entry) : '';
			s.pending = null;
			s.undo.length = 0;
			s.redo.length = 0;
			return true;
		}
		if (!doc) return false;
		let changed = false;
		if (doc.entry !== s.entry) {
			const print = fingerprint(doc.entry);
			if (print !== s.print) {
				if (!s.pending) {
					s.pending = { before: designOf(s.entry), beforePrint: s.print, t: now };
					if (s.redo.length) s.redo.length = 0;
					changed = true;
				} else s.pending.t = now;
				s.print = print;
			}
			s.entry = doc.entry;
		}
		if (s.pending && now - s.pending.t >= this.coalesceMs) changed = this.commit(s) || changed;
		return changed;
	}

	commit(s) {
		const p = s.pending;
		if (!p) return false;
		s.pending = null;
		// A burst that ended where it started (slider dragged out and back) is no step.
		if (p.beforePrint === s.print) return true;
		s.undo.push({ before: p.before, after: designOf(s.entry) });
		if (s.undo.length > this.limit) s.undo.shift();
		return true;
	}

	canUndo(ws) {
		const s = this.slots.get(ws);
		return !!s && (s.undo.length > 0 || (!!s.pending && s.pending.beforePrint !== s.print));
	}

	canRedo(ws) {
		const s = this.slots.get(ws);
		return !!s && !s.pending && s.redo.length > 0;
	}

	apply(s, design) {
		const entry = { ...s.doc.entry };
		for (const k of DESIGN_KEYS) entry[k] = design[k];
		s.doc.entry = entry;
		s.doc.dirty = true;
		s.entry = entry;
		s.print = fingerprint(entry);
	}

	/** Steps back; returns false when there is nothing to undo. */
	undo(ws) {
		const s = this.slots.get(ws);
		if (!s?.doc) return false;
		this.commit(s);
		const item = s.undo.pop();
		if (!item) return false;
		s.redo.push(item);
		this.apply(s, item.before);
		return true;
	}

	redo(ws) {
		const s = this.slots.get(ws);
		if (!s?.doc) return false;
		this.commit(s);
		const item = s.redo.pop();
		if (!item) return false;
		s.undo.push(item);
		this.apply(s, item.after);
		return true;
	}
}
