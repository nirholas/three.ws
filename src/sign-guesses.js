// Word-level sign recognition, presentation side. Shared by the /sign-language
// webcam demo and the agent chat camera button so both read the same model
// the same way: which modes are live, how a PopSign label reads to a person,
// when a guess is too weak to trust, and what to say when the camera fails.
//
// The recognition call itself lives in src/sign-input.js (mode: 'signs').

/** Credit the word model's training corpus wherever its guesses are shown (CC BY 4.0). */
// The licence (CC BY 4.0) is stated in the PopSign ASL v1.0 paper (NeurIPS
// 2023 Datasets and Benchmarks) and its supplement; see
// workers/model-asl-recognition/PROVENANCE.md.
export const SIGN_ATTRIBUTION =
	'Word signs: model trained by three.ws on PopSign ASL v1.0 (Starner et al., Georgia Tech, RIT and DPAN), CC BY 4.0.';
export const SIGN_ATTRIBUTION_URL = 'https://signdata.cc.gatech.edu/data/popsign_v1_0/';
export const SIGN_LICENCE_URL = 'https://creativecommons.org/licenses/by/4.0/';

/** Below this top-1 probability a guess is shown, but flagged as unsure. */
export const LOW_CONFIDENCE = 0.35;

// PopSign files a few signs under run-together or combined glosses. Everything
// else in the 250-sign vocabulary already reads as an English word.
const LABELS = {
	TV: 'TV',
	callonphone: 'call on phone',
	frenchfries: 'french fries',
	glasswindow: 'glass / window',
	haveto: 'have to',
	hesheit: 'he / she / it',
	icecream: 'ice cream',
	minemy: 'mine / my',
	thankyou: 'thank you',
	weus: 'we / us',
};

/** A model label as a person reads it ('thankyou' -> 'thank you'). */
export function displaySign(label) {
	return LABELS[label] ?? String(label ?? '');
}

/**
 * The word a chosen guess inserts into a message. A combined gloss inserts its
 * first reading ('he / she / it' -> 'he'): the user can edit before sending.
 */
export function insertText(label) {
	return displaySign(label).split(' / ')[0];
}

/**
 * Ranked guesses ready to render: highest probability first, at most `n`,
 * each with its display label and a whole-number percent.
 * @param {Array<{ sign: string, probability: number }>} signs
 */
export function topGuesses(signs, n = 3) {
	if (!Array.isArray(signs)) return [];
	return signs
		.filter((s) => s && typeof s.sign === 'string' && Number.isFinite(s.probability))
		.sort((a, b) => b.probability - a.probability)
		.slice(0, n)
		.map((s) => ({
			sign: s.sign,
			label: displaySign(s.sign),
			text: insertText(s.sign),
			probability: s.probability,
			percent: Math.round(Math.max(0, Math.min(1, s.probability)) * 100),
		}));
}

/** Whether a recognition is too weak to present as an answer. */
export function isLowConfidence(confidence) {
	return !Number.isFinite(confidence) || confidence < LOW_CONFIDENCE;
}

/**
 * A camera or capture failure as an actionable sentence. getUserMedia rejects
 * with a DOMException whose name says what went wrong.
 */
export function describeCaptureError(err) {
	// Proxy answers (src/sign-input.js tags them with the body's error code).
	if (err?.code === 'unconfigured') {
		return { kind: 'offline', message: 'Sign recognition is not switched on for this site yet. The avatar can still sign anything you type.' };
	}
	if (err?.code === 'worker_unavailable') {
		return { kind: 'busy', message: 'Sign recognition is waking up. Try again in about 30 seconds.' };
	}
	switch (err?.name) {
		case 'NotAllowedError':
		case 'SecurityError':
			return {
				kind: 'denied',
				message: 'Camera access is blocked. Allow the camera for this site in your browser’s address bar, then press start again.',
			};
		case 'NotFoundError':
		case 'OverconstrainedError':
			return { kind: 'no-camera', message: 'No camera was found. Connect a webcam, then press start again.' };
		case 'NotReadableError':
		case 'AbortError':
			return {
				kind: 'busy',
				message: 'Your camera is in use by another app or tab. Close it there, then press start again.',
			};
		default:
			return { kind: 'error', message: err?.message || 'Sign recognition failed. Press start to try again.' };
	}
}

const _probes = new Map();

/**
 * Whether the word-level model is live behind `apiBase`. The proxy answers the
 * signs schema with 200 only when the worker carries trained weights, so the
 * mode switch appears exactly when there is a model behind it. One request per
 * page; a network failure reads as unavailable and is retried on the next call.
 * @returns {Promise<boolean>}
 */
export function probeSignsMode(apiBase = '/api/asl-recognition', fetchImpl = globalThis.fetch) {
	if (!_probes.has(apiBase)) {
		const p = fetchImpl(`${apiBase}?mode=signs`, { headers: { accept: 'application/json' } })
			.then(async (r) => {
				if (!r.ok) return false;
				const schema = await r.json().catch(() => null);
				// The worker reports its vocabulary as a count; zero means no model.
				const labels = Array.isArray(schema?.labels) ? schema.labels.length : Number(schema?.labels);
				return Array.isArray(schema?.columns) && schema.columns.length > 0 && labels > 0;
			})
			.catch(() => {
				_probes.delete(apiBase);
				return false;
			});
		_probes.set(apiBase, p);
	}
	return _probes.get(apiBase);
}

/** Test seam: forget cached probes. */
export function _resetProbes() {
	_probes.clear();
}
