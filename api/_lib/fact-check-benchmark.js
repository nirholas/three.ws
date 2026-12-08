// Fact-check accuracy benchmark: the shared core.
//
// One place holds the things the runner script, the public read endpoint, and
// the scheduled re-run all have to agree on:
//   • the fixture contract (validateFixture)
//   • the scoring math (scoreResults), pure, unit-tested in
//     tests/api/fact-check-benchmark.test.js
//   • the degraded-run refusal (isDegraded), a run whose claims mostly ERRORED
//     measures provider availability, not verdict accuracy, and must never be
//     published as an accuracy figure
//   • citation validity (finalizeRun): every label authority and the evidence
//     the chain itself quoted are fetched and checked, see fact-check-citations.js
//   • where a published run lives (readPublishedRun / savePublishedRun) and the
//     run history, published and refused alike (appendRunHistory / readRunHistory)
//
// Storage: a published run is a single row in app_settings, the history another. The committed file
// data/_generated/fact-check-benchmark.json is the fallback (and the seed for a
// fresh environment), the DB row wins so a re-run publishes without a deploy.
// scripts/fact-check-benchmark.mjs imports this module and re-exports the pure
// halves so the existing test imports keep resolving.

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sql } from './db.js';
import { chainCitationsOf, scoreCitations, verifyCitations } from './fact-check-citations.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(HERE, '../..');
export const FIXTURE_PATH = join(REPO_ROOT, 'agents/fact-checker/benchmark/claims.json');
export const REPORT_PATH = join(REPO_ROOT, 'data/_generated/fact-check-benchmark.json');

export const VERDICT_CLASSES = ['supported', 'contradicted', 'mixed', 'insufficient'];
export const DIFFICULTIES = ['easy', 'medium', 'hard'];
// Every topic the fixture declares must carry at least this many claims, so a
// per-topic accuracy figure never rests on one or two claims.
export const MIN_CLAIMS_PER_TOPIC = 4;

// app_settings key holding the most recently published run.
export const RUN_STATE_KEY = 'fact_check_benchmark:latest_run';
// app_settings key holding every run's summary (published and refused), newest
// last, capped at HISTORY_LIMIT: two years of weekly runs.
export const HISTORY_KEY = 'fact_check_benchmark:history';
export const HISTORY_LIMIT = 104;
// Cross-instance lock so two overlapping scheduled ticks never run the suite twice.
const LOCK_KEY = 'fact_check_benchmark:lock';
const LOCK_TTL_S = 15 * 60;

// ── Pure scoring core ────────────────────────────────────────────────────────

// Group an array by a key function into { [key]: items[] }.
function groupBy(items, keyFn) {
	const out = {};
	for (const it of items) {
		const k = keyFn(it);
		(out[k] ||= []).push(it);
	}
	return out;
}

/**
 * Score a set of results against the fixture. `results` is an array of
 * { claim, expected_verdict, difficulty, topic?, actual_verdict } (actual_verdict null =
 * the chain could not be reached for that claim → counts as incorrect but is
 * tracked separately as `errors`). Returns a structured accuracy report.
 */
export function scoreResults(results) {
	const total = results.length;
	const correct = results.filter((r) => r.actual_verdict === r.expected_verdict).length;
	const errors = results.filter((r) => r.actual_verdict == null).length;

	const pct = (c, t) => (t > 0 ? Math.round((c / t) * 1000) / 10 : null);

	const byClass = {};
	const grpClass = groupBy(results, (r) => r.expected_verdict);
	for (const cls of VERDICT_CLASSES) {
		const g = grpClass[cls] || [];
		byClass[cls] = { total: g.length, correct: g.filter((r) => r.actual_verdict === r.expected_verdict).length };
		byClass[cls].accuracy_pct = pct(byClass[cls].correct, byClass[cls].total);
	}

	const byDifficulty = {};
	const grpDiff = groupBy(results, (r) => r.difficulty);
	for (const d of DIFFICULTIES) {
		const g = grpDiff[d] || [];
		byDifficulty[d] = { total: g.length, correct: g.filter((r) => r.actual_verdict === r.expected_verdict).length };
		byDifficulty[d].accuracy_pct = pct(byDifficulty[d].correct, byDifficulty[d].total);
	}

	// Per topic, over whichever topics the results carry (the fixture declares them).
	const byTopic = {};
	const grpTopic = groupBy(results.filter((r) => r.topic), (r) => r.topic);
	for (const [topic, g] of Object.entries(grpTopic).sort(([a], [b]) => a.localeCompare(b))) {
		byTopic[topic] = { total: g.length, correct: g.filter((r) => r.actual_verdict === r.expected_verdict).length };
		byTopic[topic].accuracy_pct = pct(byTopic[topic].correct, byTopic[topic].total);
	}

	// A simple confusion matrix expected→actual (only for claims that were checked).
	const confusion = {};
	for (const cls of VERDICT_CLASSES) confusion[cls] = {};
	for (const r of results) {
		if (r.actual_verdict == null) continue;
		const row = (confusion[r.expected_verdict] ||= {});
		row[r.actual_verdict] = (row[r.actual_verdict] || 0) + 1;
	}

	// Macro-F1 over the verdict classes: the unweighted mean of per-class F1, so a
	// class the checker never predicts costs as much as a common one. Errored
	// claims count as a miss for their expected class (recall) and predict nothing.
	let f1Sum = 0;
	let f1Classes = 0;
	for (const cls of VERDICT_CLASSES) {
		const tp = results.filter((r) => r.expected_verdict === cls && r.actual_verdict === cls).length;
		const fp = results.filter((r) => r.expected_verdict !== cls && r.actual_verdict === cls).length;
		const fn = results.filter((r) => r.expected_verdict === cls && r.actual_verdict !== cls).length;
		if (tp + fp + fn === 0) continue;
		f1Sum += tp === 0 ? 0 : (2 * tp) / (2 * tp + fp + fn);
		f1Classes += 1;
	}
	// Abstain rate: share of checked claims where the chain answered "insufficient".
	const checked = total - errors;
	const abstained = results.filter((r) => r.actual_verdict === 'insufficient').length;

	return {
		total,
		correct,
		errors,
		accuracy_pct: pct(correct, total),
		macro_f1: f1Classes ? Math.round((f1Sum / f1Classes) * 1000) / 1000 : null,
		abstain_rate_pct: pct(abstained, checked),
		by_class: byClass,
		by_difficulty: byDifficulty,
		by_topic: byTopic,
		confusion,
	};
}

/**
 * Validate the fixture shape and return its claims. Throws on a malformed suite, 
 * the benchmark is the product's quality bar, so a broken fixture must fail loud.
 */
export function validateFixture(fixture) {
	if (!fixture || !Array.isArray(fixture.claims)) throw new Error('fixture.claims must be an array');
	const claims = fixture.claims;
	if (claims.length < 40) throw new Error(`fixture must have ≥40 claims, has ${claims.length}`);
	const counts = Object.fromEntries(VERDICT_CLASSES.map((c) => [c, 0]));
	const topics = Array.isArray(fixture.topics) ? fixture.topics : null;
	if (!topics?.length) throw new Error('fixture.topics must list the topics the claims are stratified by');
	const topicCounts = Object.fromEntries(topics.map((t) => [t, 0]));
	for (const [i, c] of claims.entries()) {
		if (!c.claim || typeof c.claim !== 'string') throw new Error(`claims[${i}].claim missing`);
		if (!VERDICT_CLASSES.includes(c.expected_verdict)) throw new Error(`claims[${i}].expected_verdict invalid: ${c.expected_verdict}`);
		if (!c.rationale) throw new Error(`claims[${i}].rationale missing`);
		if (!DIFFICULTIES.includes(c.difficulty)) throw new Error(`claims[${i}].difficulty invalid: ${c.difficulty}`);
		if (!topics.includes(c.topic)) throw new Error(`claims[${i}].topic invalid: ${c.topic}`);
		// The label must cite its authority: a page and the sentence on it that
		// settles the verdict. finalizeRun fetches every one.
		const a = c.authority;
		if (!a || typeof a.title !== 'string' || !a.title) throw new Error(`claims[${i}].authority.title missing`);
		if (!/^https?:\/\//i.test(String(a.url || ''))) throw new Error(`claims[${i}].authority.url must be an http(s) URL`);
		if (typeof a.quote !== 'string' || a.quote.trim().split(/\s+/).length < 4) {
			throw new Error(`claims[${i}].authority.quote must quote at least four words`);
		}
		counts[c.expected_verdict]++;
		topicCounts[c.topic]++;
	}
	for (const cls of VERDICT_CLASSES) {
		if (counts[cls] < 10) throw new Error(`class "${cls}" has ${counts[cls]} claims, needs ≥10`);
	}
	for (const t of topics) {
		if (topicCounts[t] < MIN_CLAIMS_PER_TOPIC) {
			throw new Error(`topic "${t}" has ${topicCounts[t]} claims, needs at least ${MIN_CLAIMS_PER_TOPIC}`);
		}
	}
	return claims;
}

// A run whose claims mostly ERRORED measures upstream availability, not accuracy:
// every unreachable claim scores as incorrect, so the headline number reads as
// "the product is wrong" when the truth is "the chain was down". Publishing that
// to /fact-check states a false accuracy figure for a paid product, a run went
// out at 7.5% with 30 of 40 claims errored while the LLM chain was exhausted.
// Refuse to write it; the page's designed "not yet run" state is honest, a bad
// number is not.
export const MAX_ERROR_RATE = 0.1;

/** True when a scored run errored too heavily to be published as accuracy. */
export function isDegraded(score) {
	const errorRate = score.total > 0 ? score.errors / score.total : 1;
	return errorRate > MAX_ERROR_RATE;
}

/** Human-readable reason a degraded run was refused. */
export function degradedReason(score) {
	const errorRate = score.total > 0 ? score.errors / score.total : 1;
	return (
		`${score.errors}/${score.total} claims could not be checked ` +
		`(${Math.round(errorRate * 100)}% > ${Math.round(MAX_ERROR_RATE * 100)}% ceiling). ` +
		'This run measured provider availability, not verdict accuracy.'
	);
}

/**
 * A check that fell back does not count as a verdict measurement.
 *
 * The chain does NOT throw when its LLM providers are exhausted: agents/fact-
 * checker/src/llm-verdict.js#analyzeResults returns every stance as "neutral"
 * plus a `degraded` note, and computeVerdict turns that into "insufficient" at
 * 0.3 confidence. So a total provider outage produces 40 confident-looking
 * `insufficient` verdicts and ZERO errors, which sails past the error-rate
 * refusal and publishes roughly 25% as the product's accuracy. Reading
 * `result.degraded` (present on both the in-process return value and the HTTP
 * response body) is the only signal that separates "we checked and the evidence
 * was thin" from "we never got to check".
 *
 * @param {object|null} result
 * @returns {string|null} the degradation summary, or null for a full check
 */
export function degradationOf(result) {
	const d = result?.degraded;
	if (!d) return null;
	return Array.isArray(d) ? d.join('; ') : String(d);
}

/** Load and validate the committed claim suite. */
export async function loadFixture() {
	const fixture = JSON.parse(await readFile(FIXTURE_PATH, 'utf8'));
	validateFixture(fixture);
	return fixture;
}

// ── Bounded-concurrency execution ────────────────────────────────────────────

/**
 * Run every claim through `checkOne` with at most `concurrency` in flight, and
 * stop early if `deadlineMs` of wall clock is exhausted. Claims that error (or
 * are cut off by the deadline) come back with actual_verdict null, which
 * scoreResults counts as an error: so a truncated run trips the degraded-run
 * refusal instead of publishing a partial suite as a full one.
 *
 * `checkOne` may return the verdict string or the chain's full result
 * ({ verdict, sources }); with the full result, the evidence the chain quoted is
 * kept on the row as `citations` so finalizeRun can verify it.
 *
 * `spacingMs` waits between claim starts on each worker; with concurrency 1 it
 * paces a run to stay inside per-minute provider limits.
 *
 * @param {Array<object>} claims
 * @param {(claim: string) => Promise<string|{verdict?: string|null, sources?: Array<object>}|null>} checkOne
 * @param {{ concurrency?: number, deadlineMs?: number, spacingMs?: number, onResult?: Function }} [opts]
 */
export async function runClaims(claims, checkOne, { concurrency = 6, deadlineMs = Infinity, spacingMs = 0, onResult } = {}) {
	const started = Date.now();
	const results = new Array(claims.length);
	let next = 0;

	async function worker() {
		for (let n = 0; ; n++) {
			const i = next++;
			if (i >= claims.length) return;
			const c = claims[i];
			if (n > 0 && spacingMs > 0) await new Promise((r) => setTimeout(r, spacingMs));
			let actual = null;
			let citations = [];
			let errorMessage = null;
			if (Date.now() - started >= deadlineMs) {
				errorMessage = 'deadline exceeded before this claim ran';
			} else {
				try {
					const out = await checkOne(c.claim);
					if (out && typeof out === 'object') {
						actual = out.verdict ?? null;
						citations = chainCitationsOf(out);
					} else {
						actual = out ?? null;
					}
				} catch (err) {
					errorMessage = String(err?.message || err);
				}
			}
			results[i] = {
				claim: c.claim,
				expected_verdict: c.expected_verdict,
				difficulty: c.difficulty,
				...(c.topic ? { topic: c.topic } : {}),
				actual_verdict: actual,
				...(citations.length ? { citations } : {}),
				...(errorMessage ? { error: errorMessage } : {}),
			};
			onResult?.({ index: i, total: claims.length, result: results[i], errorMessage });
		}
	}

	await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, claims.length)) }, worker));
	return results;
}

/**
 * Assemble the publishable report envelope from a scored run. `citations` and
 * `degradations` come from finalizeRun; both are omitted by a caller that did
 * not verify citations.
 */
export function buildReport({ score, endpoint, fixture, claimCount, gitSha = null, citations, degradations }) {
	return {
		generated_at: new Date().toISOString(),
		endpoint,
		git_sha: gitSha,
		fixture_version: fixture?.version || '1.0.0',
		claim_count: claimCount,
		...score,
		...(citations ? { citations } : {}),
		...(degradations ? { degradations } : {}),
	};
}

/**
 * Score a finished run, verify its citations, and build the report.
 *
 * Two citation sets are fetched with one bounded pool and one deadline:
 *   • the chain's own quoted evidence (`results[].citations`, at most two per
 *     claim): the product metric, does the cited page contain the quote?
 *   • every label authority in the fixture: proves the ground truth is sourced.
 * A page that cannot be reached is a recorded degradation (listed in
 * `degradations.citations` and excluded from the validity ratio), never a
 * silent drop in the score. An errored claim is listed in
 * `degradations.claims` with its message.
 *
 * @returns {Promise<{ report: object, score: object, refused: string|null }>}
 *   `refused` is the reason the run must not be published, or null.
 */
export async function finalizeRun({ results, fixture, endpoint, gitSha = null, deadlineMs = Infinity, concurrency = 8, fetchImpl }) {
	const score = scoreResults(results);
	const chainItems = results.flatMap((r) => (r.citations || []).map((c) => ({ ...c, claim: r.claim })));
	const labelItems = fixture.claims.map((c) => ({ claim: c.claim, url: c.authority?.url, quote: c.authority?.quote }));
	const opts = { concurrency, deadlineMs, ...(fetchImpl ? { fetchImpl } : {}) };
	const checks = await verifyCitations([...chainItems, ...labelItems], opts);
	const chain = scoreCitations(checks.slice(0, chainItems.length));
	const labels = scoreCitations(checks.slice(chainItems.length));
	const degradations = {
		claims: results.filter((r) => r.actual_verdict == null).map((r) => ({ claim: r.claim, error: r.error || 'no verdict returned' })),
		citations: checks
			.map((c, i) => ({ ...c, kind: i < chainItems.length ? 'chain' : 'label' }))
			.filter((c) => c.status === 'unreachable')
			.map(({ claim, url, kind, detail }) => ({ claim, url, kind, detail })),
	};
	const report = buildReport({
		score,
		endpoint,
		fixture,
		claimCount: fixture.claims.length,
		gitSha,
		citations: { chain, labels },
		degradations,
	});
	return { report, score, refused: isDegraded(score) ? degradedReason(score) : null };
}

/**
 * The compact history row for one run. A refused run is recorded too, with its
 * reason, so an outage shows on the trend as a gap with a cause instead of the
 * score silently going stale.
 */
export function summarizeRun(report, { published = true, refused = null } = {}) {
	return {
		generated_at: report.generated_at,
		git_sha: report.git_sha ?? null,
		fixture_version: report.fixture_version ?? null,
		total: report.total,
		correct: report.correct,
		errors: report.errors,
		accuracy_pct: report.accuracy_pct,
		macro_f1: report.macro_f1 ?? null,
		abstain_rate_pct: report.abstain_rate_pct ?? null,
		chain_citation_validity_pct: report.citations?.chain?.validity_pct ?? null,
		label_citation_validity_pct: report.citations?.labels?.validity_pct ?? null,
		unreachable_citations: report.degradations?.citations?.length ?? 0,
		published,
		...(refused ? { refused } : {}),
	};
}

// ── Published-run storage (app_settings) ─────────────────────────────────────

async function ensureTable() {
	await sql`
		CREATE TABLE IF NOT EXISTS app_settings (
			key text PRIMARY KEY,
			value jsonb NOT NULL,
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`;
}

/**
 * Read the published run from the DB. Returns null when nothing is published or
 * the DB is unreachable: the caller falls back to the committed file, so a
 * database blip degrades to the last shipped run rather than to an empty page.
 */
export async function readPublishedRun() {
	try {
		const [row] = await sql`SELECT value FROM app_settings WHERE key = ${RUN_STATE_KEY}`;
		return row?.value ?? null;
	} catch {
		return null;
	}
}

/** Publish a run. Throws on a DB failure: a silent publish failure is a lie. */
export async function savePublishedRun(report) {
	await ensureTable();
	await sql`
		INSERT INTO app_settings (key, value) VALUES (${RUN_STATE_KEY}, ${JSON.stringify(report)}::jsonb)
		ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
	`;
}

/**
 * Append one run summary to the history, atomically and capped at
 * HISTORY_LIMIT (oldest dropped). One statement, so two writers never lose
 * each other's row. Throws on a DB failure.
 */
export async function appendRunHistory(entry) {
	await ensureTable();
	await sql`
		INSERT INTO app_settings (key, value) VALUES (${HISTORY_KEY}, jsonb_build_array(${JSON.stringify(entry)}::jsonb))
		ON CONFLICT (key) DO UPDATE SET
			value = (
				SELECT COALESCE(jsonb_agg(t.e ORDER BY t.ord), '[]'::jsonb)
				FROM (
					SELECT e, ord
					FROM jsonb_array_elements(app_settings.value || excluded.value) WITH ORDINALITY AS a(e, ord)
					ORDER BY ord DESC
					LIMIT ${HISTORY_LIMIT}
				) t
			),
			updated_at = now()
	`;
}

/** The run history, oldest first. Null when the DB is unreachable or empty. */
export async function readRunHistory() {
	try {
		const [row] = await sql`SELECT value FROM app_settings WHERE key = ${HISTORY_KEY}`;
		return Array.isArray(row?.value) && row.value.length ? row.value : null;
	} catch {
		return null;
	}
}

/** Claim the run lock. Returns false when another tick already holds it. */
export async function acquireLock() {
	await ensureTable();
	const rows = await sql`
		INSERT INTO app_settings (key, value)
		VALUES (${LOCK_KEY}, jsonb_build_object('until', extract(epoch from now()) + ${LOCK_TTL_S}))
		ON CONFLICT (key) DO UPDATE
			SET value = excluded.value, updated_at = now()
			WHERE (app_settings.value->>'until')::numeric < extract(epoch from now())
		RETURNING key
	`;
	return rows.length > 0;
}

export async function releaseLock() {
	await sql`
		INSERT INTO app_settings (key, value) VALUES (${LOCK_KEY}, jsonb_build_object('until', 0))
		ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
	`;
}
