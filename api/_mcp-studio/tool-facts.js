// The cost and time sentences the free studio's job tools end their
// descriptions with.
//
// An agent chooses a tool from its description before it calls anything, so
// each one says up front what a call costs, what it needs, and how long until
// there is a result. The limits are read from rate-limit.js (the same numbers
// ./handler.js enforces), and the answer bound is the dispatcher's call budget
// (./dispatch.js), so neither can drift from what serves. The run times are
// the ones measured on production: a standard forge_free took 3 minutes end to
// end on 2026-12-08, and the self-hosted TRELLIS lane finishes most jobs in 1
// to 3 minutes.

import { STUDIO_LIMITS } from '../_lib/rate-limit.js';

/** Seconds within which a call without progress notifications answers. */
export const STUDIO_ANSWER_SECONDS = 40;

const ANSWER = `Answers within ${STUDIO_ANSWER_SECONDS} s with the finished model, or with status "pending" and a job_id to collect with check_job`;

export const STUDIO_TOOL_TIMING = Object.freeze({
	forge_free: `${ANSWER}; a model is usually ready 1 to 3 minutes after the call, longer on the high tier.`,
	text_to_avatar: `${ANSWER}; an avatar is usually ready 1 to 3 minutes after the call.`,
	mesh_forge: `${ANSWER}; a mesh is usually ready 1 to 3 minutes after the call.`,
	rig_mesh: `${ANSWER}; rigging is usually done 30 to 90 seconds after the call (about a minute).`,
	forge_avatar: `${ANSWER}; generating then rigging usually takes 2 to 5 minutes in all.`,
	refine_model: `${ANSWER}; a new version is usually ready 1 to 3 minutes after the call.`,
	check_job:
		'Answers in a few seconds; the first check of a finished job can take up to about 20 seconds while it saves the model. ' +
		'Call it again after the retry_after or eta_seconds it returns until status is done or failed.',
	get_job:
		'Answers in a few seconds; the first check of a finished job can take up to about 20 seconds while it saves the model.',
});

const READS = new Set(['check_job', 'get_job']);

/** The cost sentence for one studio tool. */
export function studioCostFact(name) {
	if (READS.has(name)) return 'Cost: free, and checking never counts against a generation limit.';
	const { genBurst, genHourly } = STUDIO_LIMITS;
	return (
		'Cost: free with a free three.ws account (OAuth sign-in or an API key); ' +
		`each account can start ${genBurst.limit} generations a minute and ${genHourly.limit} an hour.`
	);
}

/**
 * The description with its cost and time sentences appended once. A tool
 * missing from the timing table keeps its own wording.
 */
export function withStudioFacts(name, description) {
	const timing = STUDIO_TOOL_TIMING[name];
	if (!timing) return description;
	const base = String(description || '').trimEnd();
	const facts = `${studioCostFact(name)} ${timing}`;
	if (base.includes(facts)) return base;
	return `${base}${/[.!?]$/.test(base) ? '' : '.'} ${facts}`;
}
