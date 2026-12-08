// Parts Studio logic that has no DOM or three.js in it, so it can be tested
// on its own (tests/segment-parts.test.js). src/segment.js wires it to the page.
//
// Three jobs:
//   summarizeSplit        reads a finished split and says what the user should
//                         know: do the parts add up to the model, is there
//                         anything to split at all, is one fused lump most of it.
//   createPartEdits       hide, isolate, recolor and delete, each with an undo.
//   partActionIcon        the SVG icon each part-row action button shows.
//   classifyStartFailure  why a split could not start (splitter off, sign in,
//                         busy) and what the visitor does next.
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

// Part-row action icons as inline SVG. Font glyphs (an eye emoji, U+2B73 for
// download) drew as empty boxes wherever the system font lacked them, so the
// action had no visible icon. Each path is a 24-unit outline in currentColor,
// so the button's hover, pressed and danger colours apply to it.
const ICON_PATHS = {
	isolate: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
	'show-all': '<path d="M9 3H3v6M15 21h6v-6M3 3l7 7M21 21l-7-7"/>',
	hide: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
	show: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
	'reset-color': '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
	delete: '<path d="M18 6L6 18M6 6l12 12"/>',
	download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
};

export function partActionIcon(name) {
	const paths = ICON_PATHS[name];
	if (!paths) throw new Error(`unknown part action icon: ${name}`);
	return `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;
}

// Why a split could not start, and what the visitor does next. `here` is the
// page's path and query, so sign-in brings them back to this exact split.
// Only a same-site path from the response is followed for sign-in.
export function classifyStartFailure(status, data, here) {
	const body = data && typeof data === 'object' ? data : {};
	if (status === 503 || body.error === 'unconfigured') {
		return { kind: 'unconfigured', message: body.message || 'The parts splitter is not running right now.' };
	}
	if (status === 401 || body.error === 'sign_in_required') {
		const raw = typeof body.sign_in_url === 'string' ? body.sign_in_url : '';
		const base = raw.startsWith('/') && !raw.startsWith('//') ? raw.split('?')[0] : '/login';
		return {
			kind: 'sign_in',
			message: body.message || 'Sign in to split a model into parts. A three.ws account is free.',
			signInHref: `${base}?next=${encodeURIComponent(here || '/segment')}`,
		};
	}
	if (status === 429 || body.error === 'rate_limited') {
		const secs = Number(body.retry_after) > 0 ? Math.ceil(Number(body.retry_after)) : 10;
		return { kind: 'busy', message: `The segmenter is busy. Try again in about ${secs} seconds.` };
	}
	if (status >= 200 && status < 300 && !body.error) return null;
	return { kind: 'error', message: body.message || `The segmenter returned ${status}.` };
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
