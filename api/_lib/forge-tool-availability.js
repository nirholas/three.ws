// Which Forge editing tools the worker fleet can serve on this deployment.
//
// The generation engines already carry a `configured` flag in the catalog
// (api/_lib/forge-tiers.js buildCatalog). The tools that run on a finished model
// did not: the page offered every one of them and learned the worker was absent
// only after the visitor clicked, from a 501/503 written for operators. On
// 2026-11-27 that was true of three tools in production (HoloPart, the texture
// worker and LATO.2 had no URL on the API service).
//
// `available` here is the exact gate each tool's handler applies before it
// dispatches (for grok_image, whether the xAI key is set, as api/forge-image.js
// checks before it calls Grok): the GCP provider's supportsMode(mode) for the regen-provider
// tools, usdWorkerConfig() for the OpenUSD export, and for auto-rig the GCP
// rigger or else the Replicate rerig model, the same two lanes POST
// /api/forge?action=rig tries in that order. It reads env presence
// only. It never sends a request to a worker, so reading it cannot wake a
// scale-to-zero GPU container.
//
// One refinement since 2026-12-27 (forgeToolAvailabilityLive): a worker the
// site reaches over plain http on its own Docker network (deploy/oracle/
// cpu-workers.sh and usd-export.sh run them next to the app) is always on, so
// its /health is asked, at most every 30 s. A container that crashed is then
// reported unavailable instead of advertised. https workers (Cloud Run and other
// scale-to-zero hosts) are still never probed, so no GPU is ever woken by it.
//
// The payload is public (it rides on the CDN-cached catalog), so it carries a
// tool id, a label and a boolean. No env var name and no worker address.

import { createRegenProvider } from '../_providers/gcp.js';
import { createRegenProvider as createReplicateProvider } from '../_providers/replicate.js';
import { createHfToolProvider, laneCooldownSeconds, LANES as SPACE_LANES } from '../_providers/hf-tools.js';
import { usdWorkerConfig } from './usd-export.js';
import { xaiImageConfigured } from './xai-image.js';

// One entry per Forge tool that needs a worker. `mode` is the regen-provider
// mode the handler checks; `worker` is the directory under workers/ that serves
// it and `handler` the API route, both for the fleet docs
// (docs/ops/forge-editing-tools.md) rather than the payload. `host` says where
// the worker can run: 'cpu' workers run on the site's own server
// (deploy/oracle/cpu-workers.sh), 'gpu' ones need an NVIDIA GPU host.
// `urlEnv` is the worker's URL variable, the one api/_providers/gcp.js reads
// for `mode` (serviceUrlEnvForMode); its key variable swaps _URL for _KEY
// (workerKeyEnvForMode). tests/api/forge-tool-availability.test.js pins both
// to the provider, so the two cannot drift.
export const FORGE_TOOLS = Object.freeze([
	Object.freeze({ id: 'remesh', urlEnv: 'GCP_REMESH_URL', host: 'cpu', label: 'Optimize and Game-Ready export', mode: 'remesh', worker: 'workers/remesh', handler: 'api/forge-remesh.js, api/forge-gameready.js' }),
	Object.freeze({ id: 'lato2', urlEnv: 'MODEL_LATO2_URL', host: 'gpu', label: 'Artist-mesh retopology', mode: 'lato2', worker: 'workers/model-lato2', handler: 'api/forge-gameready.js' }),
	Object.freeze({ id: 'stylize', urlEnv: 'GCP_STYLIZE_URL', host: 'cpu', label: 'Stylize', mode: 'stylize', worker: 'workers/stylize', handler: 'api/forge-stylize.js' }),
	Object.freeze({ id: 'segment', urlEnv: 'GCP_SEGMENT_URL', host: 'cpu', label: 'Segment into parts', mode: 'segment', worker: 'workers/segment', handler: 'api/forge-segment.js' }),
	Object.freeze({ id: 'rembg', urlEnv: 'GCP_REMBG_URL', host: 'cpu', label: 'Background removal', mode: 'rembg', worker: 'workers/rembg', handler: 'api/forge-rembg.js' }),
	Object.freeze({ id: 'rig', urlEnv: 'GCP_UNIRIG_URL', host: 'gpu', label: 'Auto-rig', mode: 'rerig', replicateFallback: true, worker: 'workers/rig', handler: 'api/forge.js?action=rig' }),
	Object.freeze({ id: 'text2motion', urlEnv: 'GCP_TEXT2MOTION_URL', host: 'cpu', cpuName: 'text2motion', label: 'Animate from text', mode: 'text2motion', worker: 'workers/model-text2motion', handler: 'api/forge-motion.js' }),
	Object.freeze({ id: 'texture', urlEnv: 'GCP_TEXTURE_URL', altUrlEnv: 'GCP_TEXTURE_REGION_URL', host: 'cpu', cpuName: 'texture-region', label: 'Magic Brush region retexture', mode: 'retex_region', worker: 'workers/texture', handler: 'api/studio/retexture-region.js' }),
	Object.freeze({ id: 'holopart', urlEnv: 'MODEL_HOLOPART_URL', host: 'gpu', label: 'Regenerate a part (HoloPart)', mode: 'holopart', worker: 'workers/model-holopart', handler: 'api/forge-holopart.js' }),
	Object.freeze({ id: 'sam3d', urlEnv: 'MODEL_SAM3D_URL', host: 'gpu', label: 'Photo to scene objects', mode: 'sam3d', worker: 'workers/model-sam3d-objects', handler: 'api/forge-scene-objects.js' }),
	Object.freeze({ id: 'triposplat', urlEnv: 'MODEL_TRIPOSPLAT_URL', host: 'gpu', label: 'Gaussian splat from an image', mode: 'triposplat', worker: 'workers/model-triposplat', handler: 'api/forge-splat.js' }),
	Object.freeze({ id: 'usd_export', host: 'cpu', label: 'OpenUSD export', usd: true, worker: 'workers/usd-export', handler: 'api/forge/export-usd.js' }),
	// Not a worker: Grok Imagine editing (Forge Workflows' Edit image, Inpaint and
	// Guided image nodes). Available exactly when the endpoint would call xAI.
	Object.freeze({ id: 'grok_image', label: 'Grok image editing', xai: true, worker: null, handler: 'api/forge-image.js, api/forge-image-edit.js' }),
]);

function regenProviderOrNull() {
	try {
		return createRegenProvider();
	} catch {
		// No GCP_RECONSTRUCTION_KEY: every worker tool is unreachable, which is
		// exactly what the handlers answer too.
		return null;
	}
}

// The Replicate lane the rig handler falls back to: a platform token plus a
// REPLICATE_RERIG_MODEL. No token means no lane, exactly as the handler sees it.
function replicateSupports(mode) {
	try {
		return createReplicateProvider().supportsMode(mode);
	} catch {
		return false;
	}
}

// The free ZeroGPU Space lane for a mode (api/_providers/hf-tools.js): on with
// HF_TOKEN, off while its daily quota is spent.
function spaceSupports(mode) {
	try {
		return createHfToolProvider().supportsMode(mode);
	} catch {
		return false;
	}
}

function usdAvailable() {
	try {
		const cfg = usdWorkerConfig();
		return Boolean(cfg?.base && cfg?.key);
	} catch {
		return false;
	}
}

// { [toolId]: { label, available } } for every tool in FORGE_TOOLS.
export function forgeToolAvailability() {
	const provider = regenProviderOrNull();
	return Object.fromEntries(
		FORGE_TOOLS.map((t) => [
			t.id,
			{
				label: t.label,
				available: t.xai
					? xaiImageConfigured()
					: t.usd
						? usdAvailable()
						: Boolean(provider?.supportsMode(t.mode)) ||
							spaceSupports(t.mode) ||
							Boolean(t.replicateFallback && replicateSupports(t.mode)),
			},
		]),
	);
}

// The worker directory name under workers/ for a tool ('workers/remesh' -> 'remesh').
const workerName = (tool) => (tool.worker || '').replace(/^workers\//, '');

// The base URL the API calls a tool's worker at, or null. Mirrors the gate
// above: the regen-provider mode's URL variable, or the OpenUSD worker config.
function workerBaseUrl(tool) {
	if (tool.usd) {
		try {
			return usdWorkerConfig()?.base || null;
		} catch {
			return null;
		}
	}
	// The worker in use: a tool's own CPU worker variable wins when set (the magic
	// brush's GCP_TEXTURE_REGION_URL), as it does in gcp.js. Kept on the table
	// rather than imported from gcp.js, so a handler test that mocks the
	// provider still loads this module.
	const value = (tool.altUrlEnv && process.env[tool.altUrlEnv]) || (tool.urlEnv ? process.env[tool.urlEnv] : null);
	return value ? String(value).replace(/\/+$/, '') : null;
}

// Only a worker on the site's own network is probed: plain http means a Docker
// network address (http://remesh:8080), which is always on and free to ask.
function probeable(base) {
	try {
		return new URL(base).protocol === 'http:';
	} catch {
		return false;
	}
}

const PROBE_TIMEOUT_MS = 2500;
const PROBE_OK_TTL_MS = 30_000;
const PROBE_FAIL_TTL_MS = 15_000;
const probeCache = new Map(); // base -> { ok, at, pending }

async function probeHealth(base, fetchImpl, now) {
	const hit = probeCache.get(base);
	if (hit && hit.pending) return hit.pending;
	if (hit && now - hit.at < (hit.ok ? PROBE_OK_TTL_MS : PROBE_FAIL_TTL_MS)) return hit.ok;
	const pending = (async () => {
		try {
			const res = await fetchImpl(`${base}/health`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
			return Boolean(res?.ok);
		} catch {
			return false;
		}
	})();
	probeCache.set(base, { ok: hit?.ok ?? false, at: hit?.at ?? 0, pending });
	const ok = await pending;
	probeCache.set(base, { ok, at: now, pending: null });
	return ok;
}

// forgeToolAvailability(), with each tool served by an always-on worker on the
// site's own network confirmed by its /health. Used by GET /api/forge?catalog.
// Probes run in parallel and are cached, so the catalog waits at most one
// PROBE_TIMEOUT_MS, and only when a worker is down or slow.
export async function forgeToolAvailabilityLive({ fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
	const tools = forgeToolAvailability();
	const replicateRig = replicateSupports('rerig');
	await Promise.all(
		FORGE_TOOLS.map(async (t) => {
			if (!tools[t.id]?.available) return;
			// Auto-rig with a Replicate lane stays offered even if its worker is down:
			// POST /api/forge?action=rig falls through to Replicate on its own.
			if (t.replicateFallback && replicateRig) return;
			// Likewise a tool with a free Space lane: the handler uses it when the
			// worker is not there, and the Space is https, so it is never probed.
			if (spaceSupports(t.mode)) return;
			const base = workerBaseUrl(t);
			if (!base || !probeable(base)) return;
			if (!(await probeHealth(base, fetchImpl, now))) tools[t.id] = { ...tools[t.id], available: false };
		}),
	);
	return tools;
}

// Test seam: forget cached probe results.
export function resetToolProbesForTests() {
	probeCache.clear();
}

// What an operator runs to bring a tool back. Env var names and script paths
// are fine here (this rides on a 503 from the tool's own endpoint, never on the
// CDN-cached catalog).
export function toolFix(id) {
	const tool = FORGE_TOOLS.find((t) => t.id === id);
	if (!tool) return null;
	if (tool.xai) return null;
	if (tool.usd) return 'Operator: run `sudo bash /opt/three-ws/usd-export.sh up` on the server (deploy/oracle/usd-export.sh).';
	const name = tool.cpuName || workerName(tool);
	if (tool.host === 'cpu') {
		return `Operator: run \`sudo bash /opt/three-ws/cpu-workers.sh up ${name}\` on the server (deploy/oracle/cpu-workers.sh). It builds ${tool.worker}, starts it next to the site and connects it.`;
	}
	const urlVar = tool.urlEnv;
	const keyVar = tool.urlEnv.replace(/_URL$/, '_KEY');
	const rig = tool.replicateFallback ? ' Or set REPLICATE_RERIG_MODEL to a Replicate rigging model.' : '';
	if (tool.mode && Object.hasOwn(SPACE_LANES, tool.mode)) {
		const wait = laneCooldownSeconds(tool.mode);
		const free = wait
			? `Its free lane (the ${SPACE_LANES[tool.mode].space} Space) has used today's GPU quota and is back in about ${Math.max(1, Math.round(wait / 60))} minutes.`
			: `Free lane: set HF_TOKEN (a Hugging Face read token) on the API service and it runs on the ${SPACE_LANES[tool.mode].space} Space within the account's daily ZeroGPU quota.`;
		return `${free} Without a daily limit: deploy ${tool.worker} on an NVIDIA GPU (docs/ops/forge-editing-tools.md) and set ${urlVar} and ${keyVar}.${rig}`;
	}
	return `Operator: ${tool.worker} needs an NVIDIA GPU. Deploy it (docs/ops/forge-editing-tools.md), then set ${urlVar} and ${keyVar} on the API service.${rig}`;
}

// The body every editing tool's endpoint answers with when its worker is not
// there. `error: 'unconfigured'` is what the Forge pages (src/forge-errors.js)
// and the MCP tools already branch on; `message` is written for the person
// using the tool, `fix` for whoever runs the server.
export function toolUnavailableBody(id) {
	const tool = FORGE_TOOLS.find((t) => t.id === id);
	const label = tool?.label || 'This tool';
	return {
		error: 'unconfigured',
		tool: id,
		message: `${label} is offline on this server right now because its worker is not running. The rest of Forge still works; try this tool again later.`,
		fix: toolFix(id),
	};
}
