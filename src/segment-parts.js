// Parts Studio logic that has no DOM or three.js in it, so it can be tested
// on its own (tests/segment-parts.test.js). src/segment.js wires it to the page.
//
// Three jobs:
//   summarizeSplit        reads a finished split and says what the user should
//                         know: do the parts add up to the model, is there
//                         anything to split at all, is one fused lump most of it.
//   createPartEdits       hide, isolate, recolor and delete, each with an undo.
//   completeHiddenSurfaces the heavy route (HoloPart fills the faces a part hid
//                         against its neighbours). The page always splits with the
//                         fast worker first, so whenever HoloPart is not deployed,
//                         refuses, fails or stays cold, the user keeps those parts
//                         and reads why the heavy step did not run.

import { toolUnavailable } from './forge-tool-availability.js';

export const SINGLE_PART_NOTE =
	'This model is one continuous surface with no separate pieces or sharp creases, so there is nothing to split.';

// One part this large reads as "the split did not work" unless the page says why.
const DOMINANT_SHARE = 0.9;

const fmt = (n) => Number(n).toLocaleString('en-US');

function faceCount(p) {
	const n = Number(p?.face_count);
	return Number.isFinite(n) && n > 0 ? n : 0;
}

export function summarizeSplit(done) {
	const parts = Array.isArray(done?.parts) ? done.parts : [];
	const partCount = parts.length || Number(done?.part_count) || 0;
	const coveredFaces = parts.reduce((sum, p) => sum + faceCount(p), 0);
	const source = Number(done?.source_faces);
	const sourceFaces = Number.isFinite(source) && source > 0 ? source : null;

	const single = done?.single_part === true || partCount === 1;
	const workerNote = typeof done?.note === 'string' ? done.note.trim() : '';
	const singleNote = single ? workerNote || SINGLE_PART_NOTE : null;

	let facesAddUp = null;
	let coverageNote = null;
	if (sourceFaces && parts.length) {
		facesAddUp = coveredFaces === sourceFaces;
		if (!facesAddUp) {
			coverageNote =
				`These parts hold ${fmt(coveredFaces)} of ${fmt(sourceFaces)} faces in the model, ` +
				'so some of the surface is missing or counted twice. Try the split again, or use another method.';
		}
	}

	let dominant = null;
	let dominantNote = null;
	if (!single && parts.length > 1 && coveredFaces > 0) {
		const biggest = parts.reduce((a, b) => (faceCount(b) > faceCount(a) ? b : a));
		const share = faceCount(biggest) / coveredFaces;
		if (share >= DOMINANT_SHARE) {
			const rounded = Math.round(share * 100) / 100;
			dominant = { id: biggest.id, name: biggest.name || biggest.id, share: rounded };
			dominantNote =
				`${Math.round(share * 100)}% of the model is one fused surface (${dominant.name}). ` +
				'Its pieces were modelled as one mesh, so the split cannot pull them apart. ' +
				'The Crease method cuts along hard edges and may separate more.';
		}
	}

	return { partCount, coveredFaces, sourceFaces, facesAddUp, coverageNote, single, singleNote, dominant, dominantNote };
}

// Only a mesh that carries per-vertex colours should be drawn with them. The
// worker tints untextured parts per face (COLOR_0) and leaves textured parts
// with their UVs and image; turning vertexColors on for those reads the missing
// attribute as black and hides the texture.
export function usesVertexColors(geometry) {
	return Boolean(geometry?.attributes?.color);
}

const HEX_RE = /^#[0-9a-f]{6}$/i;
const HISTORY_MAX = 100;

export function createPartEdits(ids) {
	const order = [...ids];
	let state = {
		parts: Object.fromEntries(order.map((id) => [id, { visible: true, deleted: false, color: null }])),
		isolated: null,
	};
	const history = [];

	const clone = (s) => ({
		parts: Object.fromEntries(Object.entries(s.parts).map(([k, v]) => [k, { ...v }])),
		isolated: s.isolated,
	});
	const live = () => order.filter((id) => !state.parts[id].deleted);

	function commit(label, mutate) {
		const before = clone(state);
		const next = clone(state);
		if (mutate(next) === false) return false;
		if (JSON.stringify(next) === JSON.stringify(before)) return false;
		history.push({ label, state: before });
		if (history.length > HISTORY_MAX) history.shift();
		state = next;
		return true;
	}

	const has = (id) => Object.prototype.hasOwnProperty.call(state.parts, id);

	return {
		get: (id) => (has(id) ? { ...state.parts[id] } : null),
		isShown: (id) => has(id) && state.parts[id].visible && !state.parts[id].deleted,
		isolatedId: () => state.isolated,
		liveIds: live,
		deletedCount: () => order.length - live().length,
		isPristine: () => order.every((id) => !state.parts[id].deleted && !state.parts[id].color),
		canUndo: () => history.length > 0,
		undoLabel: () => (history.length ? `Undo ${history[history.length - 1].label}` : ''),

		toggleVisible(id, name = id) {
			if (!has(id) || state.parts[id].deleted) return false;
			const label = `${state.parts[id].visible ? 'hide' : 'show'} ${name}`;
			return commit(label, (s) => {
				s.parts[id].visible = !s.parts[id].visible;
				s.isolated = null;
			});
		},

		isolate(id, name = id) {
			if (!has(id) || state.parts[id].deleted) return false;
			if (state.isolated === id) return this.showAll();
			return commit(`isolate ${name}`, (s) => {
				for (const k of order) s.parts[k].visible = k === id;
				s.isolated = id;
			});
		},

		showAll() {
			return commit('show all', (s) => {
				for (const k of order) s.parts[k].visible = true;
				s.isolated = null;
			});
		},

		recolor(id, hex, name = id) {
			if (!has(id) || typeof hex !== 'string' || !HEX_RE.test(hex)) return false;
			return commit(`recolor ${name}`, (s) => {
				s.parts[id].color = hex.toLowerCase();
			});
		},

		resetColor(id, name = id) {
			if (!has(id)) return false;
			return commit(`reset the color of ${name}`, (s) => {
				s.parts[id].color = null;
			});
		},

		remove(id, name = id) {
			if (!has(id) || state.parts[id].deleted) return false;
			// A kit with no parts is nothing to download; keep the last one.
			if (live().length <= 1) return false;
			return commit(`delete ${name}`, (s) => {
				s.parts[id].deleted = true;
				if (s.isolated === id) s.isolated = null;
				// Deleting the only part on screen would leave an empty viewport.
				const anyShown = order.some((k) => s.parts[k].visible && !s.parts[k].deleted);
				if (!anyShown) for (const k of order) s.parts[k].visible = true;
			});
		},

		undo() {
			const last = history.pop();
			if (!last) return null;
			state = last.state;
			return last.label;
		},
	};
}

const HOLOPART_URL = '/api/forge-holopart';

const NOTES = {
	unavailable:
		'HoloPart, the slower model that fills in hidden surfaces, is not available right now. ' +
		'These parts came from the fast splitter: each piece is exactly as it was in the model, with hidden faces left open.',
	timeout:
		'HoloPart did not finish in time (its GPU may be starting cold). ' +
		'These parts came from the fast splitter, with hidden faces left open. Try filling them again in a few minutes.',
};

function rateLimitedNote(seconds) {
	const mins = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds / 60) : null;
	const when = mins ? `in about ${mins} minute${mins === 1 ? '' : 's'}` : 'later';
	return (
		'Your tool allowance for this hour is used up, so hidden surfaces were not filled. ' +
		`The fast split below is complete. Try filling them again ${when}.`
	);
}

function failedNote(reason) {
	const why = reason ? ` (${String(reason).slice(0, 200)})` : '';
	return `HoloPart could not finish this model${why}. These parts came from the fast splitter, with hidden faces left open.`;
}

const fallback = (reason, note) => ({ kind: 'fallback', reason, note });

async function readJsonSafe(res) {
	try {
		return await res.json();
	} catch {
		return null;
	}
}

export async function completeHiddenSurfaces({
	meshUrl,
	tools,
	fetchImpl = globalThis.fetch,
	sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
	isCurrent = () => true,
	pollMs = 5000,
	maxMs = 15 * 60 * 1000,
	now = Date.now,
	headers = {},
}) {
	if (toolUnavailable(tools, 'holopart')) return fallback('unavailable', NOTES.unavailable);

	let res;
	try {
		res = await fetchImpl(HOLOPART_URL, {
			method: 'POST',
			credentials: 'include',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify({ mesh_url: meshUrl }),
		});
	} catch {
		return fallback('unavailable', NOTES.unavailable);
	}
	const started = await readJsonSafe(res);
	if (res.status === 429) {
		const header = Number(res.headers?.get?.('retry-after'));
		const seconds = Number(started?.retry_after) || header;
		return fallback('rate_limited', rateLimitedNote(seconds));
	}
	if (!res.ok || !started?.job_id) return fallback('unavailable', NOTES.unavailable);
	if (!isCurrent()) return null;

	const jobUrl = `${HOLOPART_URL}?job=${encodeURIComponent(started.job_id)}`;
	const t0 = now();
	for (;;) {
		await sleepImpl(pollMs);
		if (!isCurrent()) return null;
		if (now() - t0 >= maxMs) return fallback('timeout', NOTES.timeout);
		let poll;
		try {
			poll = await fetchImpl(jobUrl, { credentials: 'include', headers });
		} catch {
			continue; // a dropped connection is not a failed job
		}
		if (!isCurrent()) return null;
		const body = await readJsonSafe(poll);
		if (!poll.ok) {
			// 400/404 mean the job id is gone; a 5xx or 429 is worth another poll.
			if (poll.status === 400 || poll.status === 404) return fallback('failed', failedNote(body?.message));
			continue;
		}
		if (body?.status === 'done') return { kind: 'completed', data: body };
		if (body?.status === 'failed') return fallback('failed', failedNote(body.error));
	}
}
