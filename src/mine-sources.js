/**
 * Where /mine gets its items. Every source is a real endpoint; each one
 * resolves to a list or counts as a failure, so one dead feed costs only its
 * own items. Split from src/mine.js so the merge rules are testable without
 * the page (tests/mine-sources.test.js).
 */

import { createLogger } from './shared/log.js';

const log = createLogger('mine');

const AVATAR_LIMIT = 60;
const MODEL_LIMIT = 48;
const CAPTURE_LIMIT = 50;

/** The browser-local forge handle. Never minted here: an absent id means this
 *  browser has forged nothing, and hitting the feed without one would read the
 *  shared anonymous bucket. */
export function forgeClientId() {
	try {
		return localStorage.getItem('forge:cid') || null;
	} catch {
		return null;
	}
}

async function getJSON(url, { headers } = {}) {
	const res = await fetch(url, {
		credentials: 'include',
		headers: { accept: 'application/json', ...(headers || {}) },
	});
	if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
	return res.json();
}

export async function fetchSession() {
	try {
		const data = await getJSON('/api/auth/me');
		return data?.user ?? null;
	} catch {
		return null;
	}
}

export function truncate(s, n) {
	const t = String(s || '').trim();
	return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

function normalizeAgent(a) {
	return {
		kind: 'agent',
		key: `agent:${a.id}`,
		id: a.id,
		title: a.name || 'Untitled agent',
		sub: a.description ? truncate(a.description, 70) : 'AI agent',
		poster: a.avatar_thumbnail_url || null,
		model: a.avatar_model_url || null,
		href: a.home_url || `/agents/${a.id}`,
		editHref: `/agents/${a.id}/edit`,
		editLabel: 'Edit',
		createdAt: a.created_at || null,
		flag: a.onchain || a.meta?.sol_mint_address || a.meta?.erc8004_agent_id ? 'on-chain' : '',
	};
}

function normalizeAvatar(a) {
	return {
		kind: 'avatar',
		key: `avatar:${a.id}`,
		id: a.id,
		title: a.name || 'Untitled avatar',
		sub: a.visibility === 'public' ? 'Public avatar' : 'Private avatar',
		poster: a.has_thumbnail ? `/api/avatars/${encodeURIComponent(a.id)}/thumb` : null,
		model: null,
		href: `/avatars/${encodeURIComponent(a.id)}`,
		editHref: `/avatars/${encodeURIComponent(a.id)}/edit`,
		editLabel: 'Edit',
		createdAt: a.created_at || null,
		flag: '',
	};
}

const VISIBILITIES = new Set(['public', 'unlisted', 'private']);

/** The names a model card needs to rename it: the owner's own name ('' when
 *  never renamed), the name it falls back to without one, and its prompt, which
 *  search still matches after a rename. */
function modelNames(custom, prompt, fallback) {
	const own = String(custom || '').trim();
	return {
		customTitle: own,
		defaultTitle: String((own ? prompt : fallback) || prompt || 'Forged model').trim(),
		prompt: String(prompt || ''),
	};
}

function forgeAgainHref(prompt) {
	return prompt ? `/forge?prompt=${encodeURIComponent(prompt)}` : null;
}

/** A model from /api/forge/mine: the signed-in account's own, any visibility,
 *  from any device. `manage` means this visitor may rename it, change who can
 *  open it and delete it (the server checks again on every change). */
function normalizeAccountModel(m) {
	const category = m.category && m.category !== 'other' ? m.category : '';
	return {
		kind: 'model',
		key: `model:${m.id}`,
		id: m.id,
		title: truncate(m.title || m.prompt || 'Forged model', 60) || 'Forged model',
		...modelNames(m.renamed ? m.title : '', m.prompt, m.title),
		sub: category ? `3D model · ${category}` : '3D model',
		poster: m.previewImageUrl || null,
		model: m.webGlbUrl || m.glbUrl || null,
		glbUrl: m.glbUrl || null,
		visibility: VISIBILITIES.has(m.visibility) ? m.visibility : 'public',
		manage: true,
		href: `/m/${encodeURIComponent(m.id)}`,
		editHref: forgeAgainHref(m.prompt),
		editLabel: 'Forge again',
		createdAt: m.createdAt || null,
		flag: '',
	};
}

/** A generation with no model: still running, failed, or stalled past the
 *  point a worker would still answer. Failed ones offer a retry with the same
 *  words; image and rig runs have no typed prompt, so they retry from /forge. */
function normalizeUnfinished(u) {
	const running = u.status === 'generating';
	return {
		kind: 'model',
		key: `model:${u.id}`,
		id: u.id,
		title: truncate(u.title || u.prompt || 'Forged model', 60) || 'Forged model',
		sub: running ? 'Started' : u.stalled ? 'Stopped before it finished' : 'The job ended without a model',
		poster: u.previewImageUrl || null,
		model: null,
		glbUrl: null,
		visibility: null,
		manage: true,
		unfinished: running ? 'generating' : 'failed',
		// No model exists, so there is nothing to open.
		href: null,
		editHref: running ? null : u.retryPrompt ? forgeAgainHref(u.retryPrompt) : '/forge',
		editLabel: 'Try again',
		createdAt: u.createdAt || null,
		flag: running ? 'generating' : 'failed',
	};
}

function normalizeForgeCreation(c) {
	return {
		kind: 'model',
		key: `model:${c.id}`,
		id: c.id,
		title: truncate(c.title || c.prompt || 'Forged model', 60) || 'Forged model',
		...modelNames(c.title, c.prompt, c.prompt),
		sub: c.model_category && c.model_category !== 'other' ? `3D model · ${c.model_category}` : '3D model',
		poster: c.preview_image_url || null,
		model: c.web_glb_url || c.glb_url || null,
		glbUrl: c.glb_url || null,
		// This browser forged it (x-forge-client), which is ownership on its own.
		visibility: VISIBILITIES.has(c.visibility) ? c.visibility : 'public',
		manage: true,
		href: `/m/${encodeURIComponent(c.id)}`,
		// /forge?prompt= is the real re-run path (see handleQueryParams in
		// src/forge.js): it drops the original prompt back into the textarea.
		editHref: forgeAgainHref(c.prompt),
		editLabel: 'Forge again',
		createdAt: c.created_at || null,
		flag: '',
	};
}

// 360 captures from /api/pano-capture?mine=1 (docs/api-reference.md). A scene
// that is still processing or failed shows its state instead of a viewer link;
// a finished one opens in /splat. Splats are not GLB, so no <model-viewer>
// preview: the poster frame the worker rendered stands in.
const CAPTURE_SOURCE = {
	equirect_video: '360 video',
	equirect_images: '360 photo set',
	insv: '.insv recording',
	insp: '.insp photo',
};

function captureStatusLine(c) {
	if (c.status === 'succeeded') return '360 scene';
	if (c.status === 'queued') return 'Queued for processing';
	if (c.status === 'running') {
		const pct = Math.round((Number(c.progress) || 0) * 100);
		return pct > 0 ? `Processing ${pct}%` : 'Processing';
	}
	if (c.status === 'failed') return truncate(c.error?.message ? `Failed: ${c.error.message}` : 'Failed', 70);
	return 'Cancelled';
}

function normalizePanoCapture(c) {
	const done = c.status === 'succeeded' && c.viewer_url;
	return {
		kind: 'capture',
		key: `capture:${c.job_id}`,
		id: c.job_id,
		title: `Scene from ${CAPTURE_SOURCE[c.source_kind] || '360 footage'}`,
		sub: captureStatusLine(c),
		poster: c.poster_url || null,
		mono: '360',
		model: null,
		// An unfinished capture has no scene yet: its card opens the capture page
		// on that job, which shows live progress or the reason it stopped.
		href: done ? c.viewer_url : `/capture?mode=360&job=${encodeURIComponent(c.job_id)}`,
		editHref: c.status === 'failed' || c.status === 'cancelled' ? '/capture?mode=360' : null,
		editLabel: 'Capture again',
		createdAt: c.created_at || null,
		flag: c.status === 'queued' || c.status === 'running' ? 'processing' : c.status === 'succeeded' ? '' : c.status,
	};
}

/** Items from /api/users/:username/creations: models, worlds and restyles the
 *  creator made while signed in (any browser). Shape differs from the forge
 *  gallery feed, so it gets its own mapper. */
function normalizeProfileCreation(it) {
	if (it.type === 'world') {
		return {
			kind: 'world',
			key: `world:${it.id}`,
			id: it.id,
			title: truncate(it.title || it.prompt || 'Saved world', 60) || 'Saved world',
			sub: 'World',
			poster: null,
			model: it.thumbnailUrl || null,
			href: `/diorama?id=${encodeURIComponent(it.id)}`,
			editHref: null,
			editLabel: '',
			createdAt: it.createdAt || null,
			flag: '',
		};
	}
	const glb = it.thumbnailUrl || null;
	return {
		kind: 'model',
		key: `model:${it.id}`,
		id: it.id,
		title: truncate(it.title || it.prompt || 'Forged model', 60) || 'Forged model',
		sub: it.type === 'restyle' ? '3D model · restyled' : '3D model',
		poster: null,
		model: glb,
		href: it.type === 'restyle' ? `/viewer?src=${encodeURIComponent(glb || '')}` : `/m/${encodeURIComponent(it.id)}`,
		editHref: it.prompt ? `/forge?prompt=${encodeURIComponent(it.prompt)}` : null,
		editLabel: 'Forge again',
		createdAt: it.createdAt || null,
		flag: it.isRemix ? 'remix' : '',
	};
}

/**
 * Load every source in parallel. Each one resolves to a list or an error marker,
 * so one dead endpoint costs its own section and nothing else. Returns the merged
 * item list plus the number of sources that failed.
 */
export async function loadEverything(user) {
	const cid = forgeClientId();
	const username = user?.username || null;

	const jobs = [];
	if (user) {
		jobs.push({ name: 'agents', run: () => getJSON('/api/agents') });
		jobs.push({ name: 'avatars', run: () => getJSON(`/api/avatars/mine?limit=${AVATAR_LIMIT}`) });
		jobs.push({ name: 'captures', run: () => getJSON(`/api/pano-capture?mine=1&limit=${CAPTURE_LIMIT}`) });
	}
	if (user) {
		// The account's own models, every visibility, from every device. Loaded
		// before the browser and profile feeds so its richer copy of a model wins
		// the de-duplication below.
		jobs.push({
			name: 'account',
			run: () => getJSON(`/api/forge/mine?limit=${MODEL_LIMIT}&include=unfinished`),
		});
	}
	if (cid) {
		jobs.push({
			name: 'forge',
			run: () => getJSON(`/api/forge-gallery?limit=${MODEL_LIMIT}`, { headers: { 'x-forge-client': cid } }),
		});
	}
	if (username) {
		jobs.push({
			name: 'profile',
			run: () => getJSON(`/api/users/${encodeURIComponent(username)}/creations?limit=${MODEL_LIMIT}`),
		});
	}

	const settled = await Promise.allSettled(jobs.map((j) => j.run()));
	const items = [];
	let failures = 0;
	let modelsCursor = null;

	settled.forEach((result, i) => {
		const name = jobs[i].name;
		if (result.status === 'rejected') {
			failures += 1;
			log.warn(`${name} source failed`, result.reason?.message || result.reason);
			return;
		}
		const data = result.value || {};
		if (name === 'account') {
			items.push(...(data.unfinished || []).map(normalizeUnfinished));
			items.push(...(data.models || []).map(normalizeAccountModel));
			modelsCursor = data.nextBefore || null;
		} else if (name === 'agents') items.push(...(data.agents || []).map(normalizeAgent));
		else if (name === 'avatars') items.push(...(data.avatars || []).map(normalizeAvatar));
		else if (name === 'captures') items.push(...(data.captures || []).map(normalizePanoCapture));
		else if (name === 'forge') items.push(...(data.creations || []).map(normalizeForgeCreation));
		else if (name === 'profile') items.push(...(data.items || []).map(normalizeProfileCreation));
	});

	// The account, forge-gallery and profile feeds overlap for a signed-in
	// creator forging in their own browser: same row, up to three sources. First
	// write wins; the account copy (visibility, poster, mesh) is loaded first.
	const seen = new Set();
	const merged = [];
	for (const item of items) {
		if (seen.has(item.key)) continue;
		seen.add(item.key);
		merged.push(item);
	}

	merged.sort((a, b) => {
		const ta = new Date(a.createdAt || 0).getTime() || 0;
		const tb = new Date(b.createdAt || 0).getTime() || 0;
		return tb - ta;
	});

	return { items: merged, failures, sources: jobs.length, modelsCursor };
}

/**
 * The next page of the signed-in account's models, older than `before` (the
 * previous page's nextBefore). Throws on a failed read so the caller can keep
 * its Load more button and say what went wrong.
 */
export async function loadMoreModels(before) {
	const data = await getJSON(`/api/forge/mine?limit=${MODEL_LIMIT}&before=${encodeURIComponent(before)}`);
	return { items: (data.models || []).map(normalizeAccountModel), modelsCursor: data.nextBefore || null };
}
