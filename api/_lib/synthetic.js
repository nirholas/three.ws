// Synthetic Data Studio: the one code path behind POST/GET /api/synthetic and
// the generate_synthetic_dataset MCP tool.
//
// The recipe is validated by the same module the browser preview uses
// (src/synthetic/recipe.js). Catalog classes resolve to their GLB URL through
// the live asset catalog, uploaded GLBs are checked against the SSRF guard, and
// Forge-prompt classes must arrive with a finished GLB in `assets` (generate it
// first with text_to_3d or POST /api/forge). The worker (workers/synthetic-data,
// Kubric on Blender) renders every label from the scene, never from an image
// model, and its jobs are content addressed: a repeated recipe returns the
// finished job at once.
//
// Environment: GCP_SYNTHETIC_DATA_URL (worker base URL), GCP_RECONSTRUCTION_KEY
// (the shared worker bearer secret).

import { quoteRecipe, validateRecipe, PRICING } from '../../src/synthetic/recipe.js';
import { getCatalogItem } from './asset-catalog.js';
import { assertPublicHttpsUrl, SsrfError } from './ssrf.js';
import { fetchUpstream, UpstreamError } from './upstream-fetch.js';

export const SYNTHETIC_JOB_RE = /^[0-9a-f]{40}$/;
export const SYNTHETIC_STAGE_LABELS = {
	queued: 'Queued',
	fetching: 'Downloading and preparing the models',
	rendering: 'Rendering the scenes and labels',
	photoreal: 'Photoreal transfer',
	packaging: 'Writing COCO, YOLO and KITTI',
	uploading: 'Publishing the dataset',
	done: 'Ready',
};

export class SyntheticError extends Error {
	constructor(status, code, message, details) {
		super(message);
		this.name = 'SyntheticError';
		this.status = status;
		this.code = code;
		if (details) this.details = details;
	}
}

export function syntheticWorkerConfig() {
	return {
		base: (process.env.GCP_SYNTHETIC_DATA_URL || '').replace(/\/$/, ''),
		key: process.env.GCP_RECONSTRUCTION_KEY || '',
	};
}

/** Validate a caller recipe against the catalog. Throws SyntheticError(422) listing every problem. */
export function parseRecipe(input) {
	const result = validateRecipe(input);
	if (!result.ok) {
		throw new SyntheticError(422, 'invalid_recipe', result.errors[0], { errors: result.errors });
	}
	return result.recipe;
}

/** The quote the caller sees before any job runs. */
export function quoteFor(recipe) {
	return {
		...quoteRecipe(recipe),
		free: recipe.images <= PRICING.free_preview_images && !recipe.photoreal,
		free_preview_images: PRICING.free_preview_images,
		per_1000_images_usdc: PRICING.per_1000_images_usdc,
		photoreal_per_1000_images_usdc: PRICING.photoreal_per_1000_images_usdc,
	};
}

/** USDC atomics (6 decimals) to charge for a recipe, or null when it runs in the free preview tier. */
export function priceAtomicsFor(recipe) {
	const q = quoteFor(recipe);
	return q.free ? null : String(Math.round(q.total_usdc * 1e6));
}

/**
 * Map every class and distractor model to a GLB URL the worker can fetch.
 * `extra` is the caller's { name: glb url } map for Forge classes.
 */
export async function resolveAssets(recipe, extra = {}, { catalogItem = getCatalogItem } = {}) {
	const assets = {};
	const problems = [];
	const entries = [...recipe.classes, ...(recipe.distractor_assets || [])];
	for (const c of entries) {
		const override = extra && typeof extra[c.name] === 'string' ? extra[c.name] : null;
		const src = c.source;
		let url = null;
		if (override) url = override;
		else if (src.type === 'glb') url = src.url;
		else if (src.type === 'catalog') {
			const item = await catalogItem(`object:${src.id}`).catch(() => null);
			if (!item?.url) problems.push(`${c.name}: catalog id "${src.id}" is not in the asset catalog.`);
			else url = item.url;
		} else {
			problems.push(
				`${c.name}: this class is a Forge prompt. Generate its GLB first (text_to_3d or POST /api/forge), then send its URL as assets.${c.name}.`,
			);
		}
		if (!url) continue;
		try {
			assets[c.name] = await assertPublicHttpsUrl(url);
		} catch (err) {
			if (err instanceof SsrfError) problems.push(`${c.name}: ${url} is not a public https URL.`);
			else throw err;
		}
	}
	if (problems.length) throw new SyntheticError(422, 'unresolved_assets', problems[0], { errors: problems });
	return assets;
}

/** The worker's job record as the public job shape. */
export function toJob(record) {
	const stage = record.stage || record.status;
	const job = {
		job: record.job_id,
		status: record.status,
		stage,
		stage_label: SYNTHETIC_STAGE_LABELS[stage] || stage,
		progress: record.status === 'done' ? 1 : Math.round((record.progress || 0) * 100) / 100,
		images: record.images,
		images_done: record.images_done || 0,
		poll: `/api/synthetic?job=${record.job_id}`,
	};
	if (record.files) job.files = record.files;
	if (record.summary) job.summary = record.summary;
	if (record.error) job.error = record.error;
	return job;
}

const WORKER_DOWN = 'The dataset renderer is not answering right now. Try again in a minute.';

function requireConfig(cfg) {
	if (!cfg.base || !cfg.key) {
		throw new SyntheticError(
			503,
			'not_configured',
			'The synthetic dataset renderer is not configured. Set GCP_SYNTHETIC_DATA_URL and GCP_RECONSTRUCTION_KEY on the API service.',
		);
	}
	return cfg;
}

async function callWorker(cfg, path, init) {
	const r = await fetchUpstream(
		`${cfg.base}${path}`,
		{ ...init, headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' } },
		{ name: 'synthetic-data', label: 'synthetic-data', timeoutMs: 30_000, attempts: 2 },
	);
	return r.json();
}

/** Start (or reuse) a render. `recipe` is already normalized; `assets` comes from resolveAssets. */
export async function startSyntheticJob(recipe, assets, { config = syntheticWorkerConfig } = {}) {
	const cfg = requireConfig(config());
	try {
		return toJob(await callWorker(cfg, '/jobs', { method: 'POST', body: JSON.stringify({ recipe, assets }) }));
	} catch (err) {
		if (err instanceof UpstreamError && (err.status === 400 || err.status === 422)) {
			let detail = '';
			try {
				detail = JSON.parse(err.body || '').detail;
			} catch {
				detail = '';
			}
			throw new SyntheticError(422, 'worker_refused', typeof detail === 'string' && detail ? detail : 'The renderer refused that recipe.');
		}
		if (err instanceof UpstreamError && err.status === 503) {
			throw new SyntheticError(503, 'lane_unavailable', 'That option is not available on the renderer right now.');
		}
		throw new SyntheticError(502, 'worker_unavailable', WORKER_DOWN);
	}
}

export async function pollSyntheticJob(job, { config = syntheticWorkerConfig } = {}) {
	const cfg = requireConfig(config());
	if (!SYNTHETIC_JOB_RE.test(job || '')) {
		throw new SyntheticError(400, 'validation_error', 'job must be the id a render returned.');
	}
	try {
		return toJob(await callWorker(cfg, `/jobs/${job}`, { method: 'GET' }));
	} catch (err) {
		if (err instanceof UpstreamError && err.status === 404) {
			throw new SyntheticError(404, 'job_not_found', 'No render with that id. Start it again.');
		}
		throw new SyntheticError(502, 'worker_unavailable', WORKER_DOWN);
	}
}
