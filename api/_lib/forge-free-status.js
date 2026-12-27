// Is free generation working right now, and what should a person do about it?
//
// GET /api/forge?health=1 answers for operators: its overall status also covers
// the editing tools, the paid lane, the LLM chain and the world, so it reads
// "degraded" on a day when a free model still builds normally. This reduces the
// same payload to the one question a visitor or a bot has. It only reads what
// the health report already gathered: no probe, no routing, no capacity logic.
//
// Served as `free` inside ?health=1 and on its own at ?status=1.

import { BACKENDS, FREE_FALLBACK_FOR_PATH, isFreeBackend } from './forge-tiers.js';
import { freeStatusCopy } from '../../src/forge-free-status-copy.js';

// Code to one of the three public states and the next step. `path` is where to do it.
const VERDICTS = Object.freeze({
	ready: { state: 'healthy', action: 'generate', path: '/forge' },
	starting: { state: 'degraded', action: 'generate', path: '/forge' },
	busy: { state: 'degraded', action: 'generate', path: '/forge' },
	failing: { state: 'degraded', action: 'generate', path: '/forge' },
	photos_only: { state: 'degraded', action: 'use_photo', path: '/forge?mode=image' },
	text_only: { state: 'degraded', action: 'use_text', path: '/forge' },
	down: { state: 'unavailable', action: 'run_local', path: '/forge-local' },
});

// Fewer requests than this in the last hour say nothing about how it is going.
const MIN_SAMPLE = 5;
// Share of the last hour's requests that had to fail, or to wait in line,
// before the status says so.
const FAILING_SHARE = 0.25;
const QUEUED_SHARE = 0.5;

// Endings at the engine steps that are not the engines' doing: the reader's
// region, and a person who left the line.
const NOT_CAPACITY = new Set(['no_engine_in_region', 'line_left']);

// How usable one lane is: 'ready', 'starting' (cold or loading), 'busy'
// (throttled), 'out', or null when this deployment does not have it.
function laneLevel(lane) {
	if (!lane || lane.status === 'unconfigured' || lane.rotation === 'disabled') return null;
	if (lane.rotation === 'cooling') return 'out';
	if (lane.status === 'ok') return lane.idle ? 'starting' : 'ready';
	// Throttled, or the free account is out of GPU time for the day.
	if (lane.status === 'degraded') return lane.http_status === 429 || lane.quota_resets_at ? 'busy' : 'starting';
	return 'out';
}

const USABLE = ['ready', 'starting', 'busy'];
const best = (levels) => USABLE.find((level) => levels.includes(level)) || 'out';

// What people actually got in the last hour. Probes can read green while real
// builds fail, so outcomes can lower the verdict but never raise it.
function lastHour(preJob) {
	const h = preJob?.last_hour;
	if (!h || !(h.accepted >= MIN_SAMPLE)) return null;
	const engineFailures = (h.by_cause || [])
		.filter((c) => (c.stage === 'reference' || c.stage === 'submit') && !NOT_CAPACITY.has(c.cause))
		.reduce((n, c) => n + c.count, 0);
	const started = (h.jobs_created || 0) + (h.delivered_in_response || 0);
	const jobsKnown = h.jobs_created >= MIN_SAMPLE && h.lane_success_rate != null;
	return {
		dead: (started === 0 && engineFailures >= MIN_SAMPLE) || (jobsKnown && h.lane_success_rate === 0),
		failing: engineFailures / h.accepted >= FAILING_SHARE || (jobsKnown && h.lane_success_rate < 1 - FAILING_SHARE),
		queued: (h.queued_places || 0) / h.accepted >= QUEUED_SHARE,
	};
}

function verdictCode(text, photo, hour) {
	if ((text === 'out' && photo === 'out') || hour?.dead) return 'down';
	if (text === 'out') return 'photos_only';
	if (photo === 'out') return 'text_only';
	if (hour?.failing) return 'failing';
	if (text === 'busy' || photo === 'busy' || hour?.queued) return 'busy';
	if (text === 'starting' || photo === 'starting') return 'starting';
	return 'ready';
}

/**
 * The status, read from a ?health=1 payload.
 * @param {{ backends?: object, image_ladder?: object[], pre_job?: object, generated_at?: string }} health
 * @param {{ origin?: string }} [options] origin of the next step's link
 */
export function freeForgeStatus(health, { origin = 'https://three.ws' } = {}) {
	const lanes = { ready: [], starting: [], busy: [], out: [] };
	const text = [];
	const photo = [];

	// A lane that reads photos needs a drawn reference before it can take a prompt.
	const rungs = (health.image_ladder || []).filter((r) => r.configured);
	const canDraw = rungs.length === 0 || rungs.some((r) => r.state !== 'open');

	// The lanes automatic routing walks for a free request.
	for (const id of FREE_FALLBACK_FOR_PATH.image) {
		const level = laneLevel(health.backends?.[id]);
		if (!level) continue;
		lanes[level].push(id);
		const readsPhotos = BACKENDS[id].userImages !== false;
		if (readsPhotos) photo.push(level);
		if (!readsPhotos || canDraw) text.push(level);
	}
	// A free lane with no path only rescues a photo job, about one a minute, so a
	// photo that depends on one is a wait at best.
	for (const { id, paths } of Object.values(BACKENDS)) {
		if (!isFreeBackend(id) || paths.length > 0) continue;
		const level = laneLevel(health.backends?.[id]);
		if (!level) continue;
		lanes[level].push(id);
		photo.push(level === 'out' ? 'out' : 'busy');
	}

	const textLevel = best(text);
	const photoLevel = best(photo);
	const code = verdictCode(textLevel, photoLevel, lastHour(health.pre_job));
	const { state, action, path } = VERDICTS[code];
	return {
		state,
		code,
		...freeStatusCopy(code),
		next_step: { action, url: `${origin}${path}` },
		accepts: { text: code !== 'down' && textLevel !== 'out', photo: code !== 'down' && photoLevel !== 'out' },
		lanes,
		checked_at: health.generated_at || new Date().toISOString(),
	};
}
