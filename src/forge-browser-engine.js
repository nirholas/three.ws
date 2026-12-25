// /forge "This browser" engine: photo to 3D on the visitor's own graphics card,
// inside the page, with nothing to install.
//
// The generator is the one /forge-local runs (src/forge-local/): it cuts the
// object out of the photo, downloads the TripoSR engine once, and builds the GLB
// in a Web Worker on WebGPU. This module is the seam between that and the Forge
// composer: whether this device can run it, what is already downloaded, and the
// words for each step and failure. src/forge.js owns the run and the result.
//
// The photo and the model stay on the computer. Nothing here makes a request
// that carries either, and src/forge.js uploads a photo added for this engine
// only if the visitor later generates with a hosted one.
//
// Everything heavy sits behind dynamic imports, so a visitor who never picks
// this engine pays for this file alone.

import { t as ft, formatNumber } from './forge-i18n.js';

export const BROWSER_ENGINE_ID = 'browser';

/** The open model behind the engine, named on the result. */
export const BROWSER_MODEL_NAME = 'TripoSR';

// The Quality row of the composer, as levels of src/forge-local/quality.js.
const TIER_QUALITY = Object.freeze({ draft: 'low', standard: 'medium', high: 'high' });

// A graphics adapter request can hang on a broken driver. Past this, the device
// counts as having no usable card instead of being "checked" forever.
const SUPPORT_WAIT_MS = 6000;

const loadParts = async () => {
	const [client, model, quality, prep] = await Promise.all([
		import('./forge-local/client.js'),
		import('./forge-local/model.js'),
		import('./forge-local/quality.js'),
		import('./forge-photo-prep/client.js'),
	]);
	return {
		detectSupport: client.detectSupport,
		buildOnDevice: client.buildOnDevice,
		savedModelBytes: model.savedModelBytes,
		totalBytes: model.MODEL_BYTES,
		availableQualities: quality.availableQualities,
		preparePhoto: prep.preparePhoto,
	};
};

function coded(code, message) {
	return Object.assign(new Error(message), { code });
}

function withTimeout(promise, ms, onTimeout) {
	let timer;
	const late = new Promise((resolve) => {
		timer = setTimeout(() => resolve(onTimeout), ms);
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/**
 * The engine as the composer sees it. `onChange()` fires when the support answer
 * or the saved download changes.
 *
 * `problem` is undefined until the device has been checked, null when it can run
 * the engine, and otherwise a reason code of src/forge-local/client.js.
 */
export function createBrowserEngine({ onChange = () => {}, load = loadParts, supportWaitMs = SUPPORT_WAIT_MS } = {}) {
	let problem;
	let savedBytes = 0;
	let totalBytes = 0;
	let tiers = Object.keys(TIER_QUALITY);
	let parts = null;
	let checking = null;

	function getParts() {
		parts ??= load().catch((err) => {
			parts = null; // a dropped connection may succeed on the next press
			// i18n-exempt: for the log; the page shows browserErrorCopy(code)
			throw coded('engine_load', err?.message || 'The engine code did not load.');
		});
		return parts;
	}

	async function refreshSaved() {
		const p = await getParts();
		totalBytes = p.totalBytes;
		savedBytes = await p.savedModelBytes().catch(() => 0);
		onChange();
	}

	/** Whether this device can run the engine. Asked once; resolves the problem code or null. */
	function check() {
		checking ??= (async () => {
			try {
				const p = await getParts();
				problem = await withTimeout(p.detectSupport(), supportWaitMs, 'gpu');
				totalBytes = p.totalBytes;
				const levels = p.availableQualities();
				tiers = Object.keys(TIER_QUALITY).filter((tier) => levels.includes(TIER_QUALITY[tier]));
				savedBytes = problem ? 0 : await p.savedModelBytes().catch(() => 0);
			} catch {
				// The code did not arrive: say nothing about the device, ask again later.
				checking = null;
				return undefined;
			}
			onChange();
			return problem;
		})();
		return checking;
	}

	/** The object without its background, or an error coded no_subject / prep_timeout. */
	async function cutOut(photo, { signal, onProgress } = {}) {
		const p = await getParts();
		// The processor cuts the photo out in seconds and leaves the graphics card
		// free for the build, as /forge-local does.
		const result = await p.preparePhoto(photo, { provider: 'wasm', signal, onProgress });
		// i18n-exempt: for the log; the page shows browserErrorCopy(code)
		if (!result.cutout) throw coded('no_subject', 'No subject found.');
		return result.cutout;
	}

	/** Build a GLB from a cutout at a composer tier. Resolves { blob, triangles, timings }. */
	async function build(cutout, { tier, signal, onProgress } = {}) {
		const p = await getParts();
		if (signal?.aborted) throw new DOMException('Stopped.', 'AbortError');
		try {
			const { glb, triangles, timings } = await p.buildOnDevice(cutout, { quality: TIER_QUALITY[tier], signal, onProgress });
			return { blob: new Blob([glb], { type: 'model/gltf-binary' }), triangles, timings };
		} finally {
			refreshSaved().catch(() => {});
		}
	}

	return {
		check,
		cutOut,
		build,
		get problem() {
			return problem;
		},
		get savedBytes() {
			return savedBytes;
		},
		get totalBytes() {
			return totalBytes;
		},
		/** The composer tiers this device can hold; all of them until it was checked. */
		get tiers() {
			return tiers;
		},
		/** False only once the device is known not to run it. */
		get available() {
			return !problem;
		},
	};
}

// Words ------------------------------------------------------------------------

function megabytes(bytes) {
	return formatNumber(Math.round(bytes / 1e6));
}

/** Why the engine is not offered on this device, in one sentence. */
export function browserProblemText(problem) {
	switch (problem) {
		case 'browser':
		case 'webgpu':
			return ft('forge.ui.browser_no_webgpu', 'This browser cannot reach your graphics card. Try a current Chrome or Edge.');
		case 'gpu':
			return ft('forge.ui.browser_no_gpu', 'No usable graphics card was found. If this computer has one, turn on hardware acceleration in the browser settings.');
		case 'gpu_small':
			return ft('forge.ui.browser_gpu_small', 'The graphics card in this computer is too small for it.');
		case 'memory':
			return ft('forge.ui.browser_memory', 'This computer needs at least 4 GB of memory for it.');
		case 'phone':
			return ft('forge.ui.browser_phone', 'It needs a laptop or desktop.');
		default:
			return '';
	}
}

/** What the first build will download, or that nothing will. */
export function browserDownloadText({ savedBytes = 0, totalBytes = 0 } = {}) {
	if (!totalBytes) return '';
	if (savedBytes >= totalBytes) return ft('forge.ui.browser_dl_saved', 'engine already downloaded');
	if (savedBytes > 0) {
		return ft('forge.ui.browser_dl_rest', 'downloads the remaining {{mb}} MB first', { mb: megabytes(totalBytes - savedBytes) });
	}
	return ft('forge.ui.browser_dl_first', 'downloads its engine once ({{mb}} MB)', { mb: megabytes(totalBytes) });
}

/**
 * One progress message of the build worker as the wait meter shows it:
 * { step, pct }, with pct null while a step has no real measure.
 */
export function browserProgress({ stage, loaded = 0, total = 0, network } = {}) {
	const pct = total ? Math.round((loaded / total) * 100) : null;
	switch (stage) {
		case 'photo':
			return { step: ft('forge.ui.browser_step_photo', 'Cutting out the object'), pct: null };
		case 'download':
			return {
				step: network
					? ft('forge.ui.browser_step_download', 'Downloading the engine, {{done}} of {{all}} MB', {
							done: megabytes(loaded),
							all: megabytes(total),
						})
					: ft('forge.ui.browser_step_open', 'Opening the engine'),
				pct,
			};
		case 'shape':
			return { step: ft('forge.ui.browser_step_shape', 'Working out the shape'), pct: null };
		case 'surface':
			return { step: ft('forge.ui.browser_step_surface', 'Building the surface'), pct };
		case 'paint':
			return { step: ft('forge.ui.browser_step_paint', 'Painting the texture'), pct };
		default:
			return { step: ft('forge.ui.browser_step_start', 'Starting the engine on your graphics card'), pct: null };
	}
}

// Failures a lighter build can avoid.
const TOO_HEAVY = new Set(['worker_crashed', 'run_failed']);

/** { title, message } for a failed run. `lighter`: a lower quality can still be picked. */
export function browserErrorCopy(code, { lighter = false } = {}) {
	const copy = errorWords(code);
	if (!lighter || !TOO_HEAVY.has(code)) return copy;
	return { ...copy, message: `${copy.message} ${ft('forge.ui.browser_err_lighter', 'A lower quality needs less.')}` };
}

function errorWords(code) {
	switch (code) {
		case 'engine_load':
		case 'model_download':
			return {
				title: ft('forge.ui.browser_err_download_title', 'The engine download stopped'),
				message: ft(
					'forge.ui.browser_err_download_msg',
					'What already arrived is saved. Check your connection, then press Try again to continue from there.',
				),
			};
		case 'model_checksum':
			return {
				title: ft('forge.ui.browser_err_checksum_title', 'The engine download was damaged'),
				message: ft('forge.ui.browser_err_checksum_msg', 'It has been removed. Press Try again to download a fresh copy.'),
			};
		case 'no_subject':
		case 'empty_surface':
			return {
				title: ft('forge.ui.browser_err_subject_title', 'No clear object in this photo'),
				message: ft(
					'forge.ui.browser_err_subject_msg',
					'Use a photo with one object, whole in the frame, on a plain background.',
				),
			};
		case 'prep_timeout':
			return {
				title: ft('forge.ui.browser_err_prep_title', 'Cutting out the object took too long'),
				message: ft('forge.ui.browser_err_busy_msg', 'Close other heavy tabs or apps, then press Try again.'),
			};
		case 'worker_crashed':
			return {
				title: ft('forge.ui.browser_err_crash_title', 'The engine stopped'),
				message: ft(
					'forge.ui.browser_err_crash_msg',
					'This computer may have run out of memory. Close other tabs, then press Try again.',
				),
			};
		default:
			return {
				title: ft('forge.ui.browser_err_run_title', 'Your graphics card could not finish the model'),
				message: ft('forge.ui.browser_err_busy_msg', 'Close other heavy tabs or apps, then press Try again.'),
			};
	}
}
