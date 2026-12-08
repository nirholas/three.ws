// Translate one spoken line on the NVIDIA translation lane and refuse it
// unless a back-translation by a second model agrees with the source.
//
// Used by POST /api/tts/speak-in-language so an avatar never speaks a wrong
// sentence. The lane is the one the site's own localization already uses
// (scripts/lib/i18n-nvidia.mjs): the per-locale model the FLORES-200 evaluation
// picked (scripts/lib/i18n-nvidia-routes.json) translates, and a DIFFERENT
// model on the same NIM key translates the result back. The two passes have to
// agree by character n-gram F-score (chrF) at or above CHECK_THRESHOLD, and
// every protected token (numbers, names, anything the caller asked to keep)
// has to come through verbatim, or the line is refused.
//
// Protected tokens never reach the model as text: each is swapped for a
// numbered [[T0]] placeholder before translation and restored afterwards, the
// same contract the localization pipeline uses for brand names. A name cannot
// be transliterated and a number cannot be reworded when the model never sees
// either one; a dropped or duplicated placeholder fails validation.

import {
	NVIDIA_TRANSLATION_CANDIDATES,
	NVIDIA_DEFAULT_MODEL,
	loadNvidiaRoutes,
	resolveNvidiaModel,
	nvidiaTranslate,
	promptLanguageName,
} from '../../scripts/lib/i18n-nvidia.mjs';

/**
 * The agreement a back-translation must reach, as chrF (0 to 100) between the
 * source line and the back-translated line, both with placeholders in place.
 *
 * Calibrated on 2026-12-08 on the 20 fixed sentences in
 * tests/fixtures/multilingual-lines.json in every supported language
 * (docs/multilingual-avatar.md, "Translation check"). Faithful translations
 * back-translated at chrF 41.5 to 100, medians 79 to 95 by language; the low
 * end is honest paraphrase ("I will show you around today" read back as "I am
 * your guide" in Chinese, 47.8). A translation of the wrong sentence never
 * scored above 35 (Chinese, 34.9; under 22 everywhere else). 40 sits above
 * every wrong-sentence control and below every faithful line. A translation
 * that drops half the line can still score 57 to 66, which is what
 * COVERAGE_RANGE is for.
 */
export const CHECK_THRESHOLD = 40;

/**
 * The back-translation must also cover the line: its length (placeholders in
 * place, same language as the source) within this range of the source's. chrF
 * is recall-weighted but still forgives a lost clause (a back-translation cut
 * to its first half scored up to 66), and such a line comes back at about half
 * the source's length. On the 2026-12-08 run, 157 faithful lines came back
 * between 0.75 and 1.36 of the source's length (all but one at 0.82 or more),
 * and 156 of 157 dropped-half controls came back at 0.68 or less. The one at
 * 0.83 (a Hindi line whose first half is its longer clause) is still refused,
 * by its chrF.
 */
export const COVERAGE_RANGE = Object.freeze({ min: 0.75, max: 1.7 });

/** Lines longer than this are refused before any model call. */
export const MAX_LINE_CHARS = 500;

const SEGMENT_KEY = 'avatar.spoken_line';

// Scripts a translation into these languages must actually be written in. A
// reply in the wrong script (the model answering in English, or copying the
// source) fails validation instead of being read out by the wrong voice.
const SCRIPT_TESTS = {
	zh: /[一-鿿]/,
	ja: /[぀-ヿ一-鿿]/,
	hi: /[ऀ-ॿ]/,
};

// ── chrF ────────────────────────────────────────────────────────────────────

function charNgrams(text, n) {
	const s = String(text ?? '')
		.normalize('NFKC')
		.toLowerCase()
		.replace(/\s+/g, '');
	const counts = new Map();
	for (let i = 0; i + n <= s.length; i++) {
		const g = s.slice(i, i + n);
		counts.set(g, (counts.get(g) || 0) + 1);
	}
	return counts;
}

/**
 * chrF (Popovic 2015): the F-beta score of character n-gram precision and
 * recall averaged over n = 1..6, whitespace removed so it works the same for
 * scripts written without spaces. 0 to 100.
 */
export function chrfScore(reference, hypothesis, { maxN = 6, beta = 2 } = {}) {
	let pSum = 0;
	let rSum = 0;
	let orders = 0;
	for (let n = 1; n <= maxN; n++) {
		const ref = charNgrams(reference, n);
		const hyp = charNgrams(hypothesis, n);
		let refTotal = 0;
		let hypTotal = 0;
		for (const c of ref.values()) refTotal += c;
		for (const c of hyp.values()) hypTotal += c;
		if (!refTotal || !hypTotal) {
			if (refTotal || hypTotal) orders++;
			continue;
		}
		let match = 0;
		for (const [g, c] of hyp) match += Math.min(c, ref.get(g) || 0);
		pSum += match / hypTotal;
		rSum += match / refTotal;
		orders++;
	}
	if (!orders) return 0;
	const p = pSum / orders;
	const r = rSum / orders;
	if (!p && !r) return 0;
	const b2 = beta * beta;
	return (100 * (1 + b2) * p * r) / (b2 * p + r);
}

// ── protected tokens ────────────────────────────────────────────────────────

// A number with its unit sign, and a short capital suffix that is part of it
// ("3D", "4K"), so a placeholder never splits a word.
const NUMBER_RE = /[$€£¥]?\d+(?:[.,:/]\d+)*(?:%|[A-Z]{1,3}\b)?/g;
// Names a line must keep: a run of two or more capitalised words ("Maria
// Lopez", "David Chen"), a word with inner capitals ("iPhone", "YouTube"), a
// domain ("three.ws"), or an @handle. A lone capitalised word is left to the
// model on purpose: in a Latin-script line it is as often a place the target
// language names its own way ("Tokyo" is "Tokio" in Spanish) or a weekday as it
// is a person, and a caller who needs one kept passes it in `keep`.
const NAME_RE = /(?:@[A-Za-z][\w.]*|\b[a-z0-9-]+\.[a-z]{2,}\b|\b[A-Za-z]*[a-z][A-Z]\w*\b|\b\p{Lu}[\p{L}'-]*(?:\s+\p{Lu}[\p{L}'-]*)+)/gu;
// Capitalised words that are never part of a name: weekdays and months, which
// translate, and the words a sentence most often starts with.
const NOT_NAME = new Set(
	(
		'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december ' +
		'i a an the this that these those my your our his her their its we you he she they it hello hi hey welcome thanks thank please good dear today tomorrow yesterday ' +
		'el la los las un una mi tu su hola buenos buenas gracias por le les une mon ton son bonjour merci der die das ein eine mein dein hallo danke il lo gli uno ciao grazie'
	).split(' '),
);
const LATIN_SOURCE = new Set(['en', 'es', 'fr', 'de', 'it', 'vi']);

function nameFromRun(value) {
	const words = value.split(/\s+/);
	// Split the run at every word that is not a name and keep the longest piece
	// of two or more words ("Thursday David Chen" -> "David Chen").
	let best = [];
	let cur = [];
	for (const w of [...words, '']) {
		if (w && !NOT_NAME.has(w.toLowerCase().replace(/['-]+$/, ''))) {
			cur.push(w);
			continue;
		}
		if (cur.length > best.length) best = cur;
		cur = [];
	}
	return best.length >= 2 ? best.join(' ') : null;
}

/**
 * The substrings of `text` a translation must carry through verbatim, in
 * order of appearance: numbers always; names only in Latin-script sources,
 * where capitalisation marks them; plus every string in `keep`.
 */
export function protectedTokens(text, { sourceCode = 'en', keep = [] } = {}) {
	const src = String(text ?? '');
	const spans = [];
	const add = (start, value) => {
		const end = start + value.length;
		if (!value.trim()) return;
		if (spans.some((s) => start < s.end && end > s.start)) return;
		spans.push({ start, end, value });
	};
	for (const k of keep) {
		const v = String(k ?? '').trim();
		if (!v) continue;
		let i = src.indexOf(v);
		while (i !== -1) {
			add(i, v);
			i = src.indexOf(v, i + v.length);
		}
	}
	for (const m of src.matchAll(NUMBER_RE)) add(m.index, m[0]);
	if (LATIN_SOURCE.has(sourceCode)) {
		for (const m of src.matchAll(NAME_RE)) {
			if (!/\s/.test(m[0])) {
				add(m.index, m[0]);
				continue;
			}
			const name = nameFromRun(m[0]);
			if (name) add(m.index + m[0].indexOf(name), name);
		}
	}
	return spans.sort((a, b) => a.start - b.start).map((s) => s.value);
}

/** Replace each protected token with [[Tn]]. Returns { masked, tokens }. */
export function maskTokens(text, tokens) {
	let masked = String(text ?? '');
	const used = [];
	let cursor = 0;
	for (const t of tokens) {
		const i = masked.indexOf(t, cursor);
		if (i === -1) continue;
		const ph = `[[T${used.length}]]`;
		masked = masked.slice(0, i) + ph + masked.slice(i + t.length);
		cursor = i + ph.length;
		used.push(t);
	}
	return { masked, tokens: used };
}

/** Put the tokens back. Throws a validation error when a placeholder is missing or repeated. */
export function unmaskTokens(text, tokens) {
	let out = String(text ?? '');
	for (let i = 0; i < tokens.length; i++) {
		const ph = `[[T${i}]]`;
		const count = out.split(ph).length - 1;
		if (count !== 1) {
			throw validationError(
				count === 0
					? `the placeholder ${ph} (standing for "${tokens[i]}") is missing; copy every [[Tn]] token exactly once`
					: `the placeholder ${ph} appears ${count} times; copy it exactly once`,
			);
		}
		out = out.replace(ph, tokens[i]);
	}
	if (/\[\[T\d+\]\]/.test(out)) throw validationError('the reply contains a placeholder that is not in the source');
	return out;
}

function validationError(message) {
	const err = new Error(message);
	err.code = 'invalid_translation';
	return err;
}

// One Han, kana or Hangul character carries about what three Latin letters do
// (a 12-character Chinese line back-translates to about 50 English letters), so
// a length comparison across scripts counts each as three.
const DENSE_CHAR = /[\u1100-\u11ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/u;

/** A line's length in Latin-letter equivalents, for comparing lengths across scripts. */
export function carriedLength(text) {
	let n = 0;
	for (const ch of String(text ?? '').replace(/\s+/g, ' ').trim()) n += DENSE_CHAR.test(ch) ? 3 : 1;
	return n;
}

/**
 * Reject a reply that is not just the translation: commentary, a label, the
 * source copied back, the wrong script, or a length that cannot be the same
 * sentence. Returns the cleaned line.
 */
export function validateTranslation(reply, { source, targetCode }) {
	let line = String(reply ?? '').trim();
	line = line.replace(/^["“”'`]+|["“”'`]+$/g, '').trim();
	if (!line) throw validationError('the reply was empty');
	if (/\n\s*\n/.test(line) || /^(translation|here is|note)\b/i.test(line)) {
		throw validationError('the reply carried commentary; return only the translated sentence');
	}
	const ratio = carriedLength(line) / Math.max(1, carriedLength(source));
	if (ratio > 4 || ratio < 0.25) throw validationError('the reply is not the same length as one translated sentence');
	const script = SCRIPT_TESTS[targetCode];
	if (script && !script.test(line)) throw validationError('the reply is not written in the target script');
	return line;
}

// ── translation ─────────────────────────────────────────────────────────────

let routesCache = null;
function routes() {
	if (!routesCache) routesCache = loadNvidiaRoutes();
	return routesCache;
}

/**
 * The forward model and the second (checking) model for a target locale. The
 * forward model is the evaluation's pick; the checker is the locale's measured
 * fallback, or the next candidate that is not the forward model.
 */
export function translationModels(locale, table = routes()) {
	const r = resolveNvidiaModel(locale, table);
	const forward = r.eligible && r.model ? r.model : NVIDIA_DEFAULT_MODEL;
	const fallback = r.fallback && r.fallback !== forward ? r.fallback : null;
	const checker =
		fallback ||
		NVIDIA_TRANSLATION_CANDIDATES.find((m) => m !== forward && !/riva-translate/i.test(m)) ||
		NVIDIA_TRANSLATION_CANDIDATES.find((m) => m !== forward);
	return { forward, checker, eligible: r.eligible !== false };
}

async function translateOnce({ model, text, fromName, toName, key, reference = '', fetchImpl }) {
	let out;
	try {
		out = await nvidiaTranslate({
			model,
			langName: toName,
			fromName,
			payload: { [SEGMENT_KEY]: text },
			reference,
			key,
			temperature: 0.1,
			topP: 0.9,
			timeoutMs: 30_000,
			fetchImpl,
		});
	} catch (e) {
		// An HTTP failure keeps its status (429, 5xx) for the caller; a reply that
		// could not be parsed (no tagged segment, not a JSON object) is an invalid
		// translation and earns the one corrective retry.
		if (e?.status) throw e;
		throw validationError(`the reply could not be read (${e?.message || 'unparseable'})`);
	}
	const value = out?.[SEGMENT_KEY];
	if (typeof value !== 'string') throw validationError('the reply did not contain the translated line');
	return value;
}

// Models that answered 429, and until when (ms) this instance leaves them be.
// Without it every visitor's line would knock on a throttled model first, and
// the knocking itself keeps a sliding-window limit closed.
const COOL_DOWN_DEFAULT_S = 30;
const COOL_DOWN_MAX_S = 300;
const cooling = new Map();

function coolDown(model, retryAfterS) {
	const s = Math.min(COOL_DOWN_MAX_S, Math.max(1, Number(retryAfterS) || COOL_DOWN_DEFAULT_S));
	cooling.set(model, Date.now() + s * 1000);
}

function coolingDown(model) {
	const until = cooling.get(model);
	if (!until) return false;
	if (Date.now() < until) return true;
	cooling.delete(model);
	return false;
}

/** Forget every cool-down (tests, and a manual reset). */
export function resetModelCooldowns() {
	cooling.clear();
}

/**
 * Translate with structured output, validate, and retry once. A reply that
 * fails validation is retried with the validation error in the prompt (on the
 * JSON-mode model, since Riva Translate reads extra instructions as text to
 * translate). A busy or failing model (429, 5xx) is not asked again: the retry
 * goes to the checking model, which answers on its own rate limit, so a
 * throttled Ultra costs the visitor one fast refusal instead of a wait.
 */
async function translateValidated({ models, masked, tokens, source, from, to, key, fetchImpl }) {
	const fromName = promptLanguageName(from.locale, from.native);
	const toName = promptLanguageName(to.locale, to.native);
	let lastError = null;
	// A model still cooling down from a 429 is not asked first.
	if (coolingDown(models.forward) && !coolingDown(models.checker)) {
		models = { forward: models.checker, checker: models.forward };
	}
	for (let i = 0; i < 2; i++) {
		let attempt = { model: models.forward, reference: '' };
		if (i === 1) {
			const busy = Boolean(lastError?.status);
			attempt = {
				model: busy || /riva-translate/i.test(models.forward) ? models.checker : models.forward,
				reference: busy
					? ''
					: `Your previous reply was rejected: ${lastError?.message}. Translate the sentence again, following every rule.`,
			};
		}
		try {
			const raw = await translateOnce({ model: attempt.model, text: masked, fromName, toName, key, reference: attempt.reference, fetchImpl });
			const clean = validateTranslation(raw, { source, targetCode: to.code });
			const restored = unmaskTokens(clean, tokens);
			return { masked: clean, text: restored, model: attempt.model };
		} catch (e) {
			if (e.code !== 'invalid_translation' && !(e.status >= 500) && e.status !== 429) throw e;
			if (e.status === 429) coolDown(attempt.model, e.retryAfter);
			lastError = e;
		}
	}
	const err = new Error(`The translation model did not return a usable line: ${lastError?.message}`);
	err.code = lastError?.status === 429 ? 'rate_limited' : 'translation_invalid';
	throw err;
}

// Back-translation models, fastest first. The check reads a short line in the
// source language, where the small models are as good as the large one and far
// less contended (Ultra also serves the site's default chat rung).
const BACK_ORDER = [
	'nvidia/nemotron-3.5-lightning-30b-a3b',
	'nvidia/riva-translate-4b-instruct-v2',
	'nvidia/nemotron-3-ultra-550b-a55b',
].filter((m) => NVIDIA_TRANSLATION_CANDIDATES.includes(m));

/** The back-translation pair for a line the forward pass gave to `forwardModel`: never that model. */
export function backTranslationModels(forwardModel) {
	const order = BACK_ORDER.filter((m) => m !== forwardModel);
	return { forward: order[0], checker: order[1] || order[0] };
}

/** True when a back-translation agrees with the line and covers all of it. */
export function checkPasses({ score, coverage }) {
	return score >= CHECK_THRESHOLD && coverage >= COVERAGE_RANGE.min && coverage <= COVERAGE_RANGE.max;
}

/**
 * Translate `text` from one supported language to another and check it.
 *
 *   { text, from, to, keep?, key, fetchImpl? }
 *     from / to are entries of SPEAK_LANGUAGES (api/_lib/speak-languages.js)
 *   -> { text, model, check: { score, threshold, coverage, model, translationModel, backTranslation, tokens, attempts } }
 *
 * Throws .code 'translation_check_failed' (with .check) when two attempts both
 * fail checkPasses (agreement under CHECK_THRESHOLD or coverage out of range), 'translation_invalid' when the model never
 * returns a usable line, 'rate_limited' on a 429; any other provider failure is
 * rethrown with its HTTP status.
 */
export async function translateChecked({ text, from, to, keep = [], key, fetchImpl }) {
	const tokensAll = protectedTokens(text, { sourceCode: from.code, keep });
	const { masked, tokens } = maskTokens(text, tokensAll);
	const forwardModels = translationModels(to.locale);
	const checks = [];
	for (let attempt = 1; attempt <= 2; attempt++) {
		// The retry swaps the forward and checking models, so a second attempt is
		// a genuinely independent translation rather than the same sample again.
		const models =
			attempt === 1 ? forwardModels : { forward: forwardModels.checker, checker: forwardModels.forward };
		const forward = await translateValidated({ models, masked, tokens, source: text, from, to, key, fetchImpl });
		const back = await translateValidated({
			models: backTranslationModels(forward.model),
			masked: forward.masked,
			tokens,
			source: forward.masked,
			from: to,
			to: from,
			key,
			fetchImpl,
		});
		const score = Number(chrfScore(masked, back.masked).toFixed(1));
		const coverage = Number((back.masked.length / Math.max(1, masked.length)).toFixed(2));
		const check = {
			score,
			threshold: CHECK_THRESHOLD,
			coverage,
			model: back.model,
			translationModel: forward.model,
			backTranslation: back.text,
			tokens,
			attempts: attempt,
		};
		checks.push(check);
		if (checkPasses(check)) return { text: forward.text, model: forward.model, check };
	}
	const last = checks[checks.length - 1];
	const err = new Error(
		`The translation did not survive a back-translation check (score ${last.score}, needs ${CHECK_THRESHOLD}; coverage ${last.coverage}, needs ${COVERAGE_RANGE.min} to ${COVERAGE_RANGE.max}).`,
	);
	err.code = 'translation_check_failed';
	err.check = last;
	throw err;
}
