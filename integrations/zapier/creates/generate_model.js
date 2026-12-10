'use strict';

// Submit a text-to-3D job, then check it up to MAX_POLLS times, POLL_EVERY_MS
// apart, so a cached or quick draft returns its GLB in this one step. Zapier
// stops an action after 30 seconds, so polling also stops once BUDGET_MS has
// gone by, and a job still running after that returns its job ID and
// status instead: finish it with Find 3D Model Generation, or build the next
// Zap on the New 3D Model Generated trigger, which fires when it lands.

const { ORIGIN, TERMINAL_JOB, json, timing } = require('../lib/api');
const { generationOutputFields, generationFrom } = require('../lib/fields');
const samples = require('../lib/samples');

const MAX_POLLS = 6;
const POLL_EVERY_MS = 3_000;
const BUDGET_MS = 24_000;

const perform = async (z, bundle) => {
	const prompt = String(bundle.inputData.prompt || '').trim();
	const tier = bundle.inputData.tier || 'draft';
	const submitted = json(
		await z.request({
			url: `${ORIGIN}/api/forge`,
			method: 'POST',
			body: { prompt, tier, path: 'image', aspect_ratio: '1:1' },
		}),
	);
	const known = {
		jobId: submitted.job_id,
		prompt,
		tier: submitted.tier || tier,
		creationId: submitted.creation_id,
		previewImageUrl: submitted.preview_image_url,
		backend: submitted.backend,
		cached: submitted.cached === true,
	};
	let latest = submitted;
	const started = Date.now();
	for (let poll = 0; poll < MAX_POLLS && submitted.job_id && !TERMINAL_JOB.has(latest.status); poll++) {
		if (Date.now() - started + POLL_EVERY_MS > BUDGET_MS) break;
		await timing.sleep(POLL_EVERY_MS);
		latest = json(await z.request({ url: `${ORIGIN}/api/forge`, params: { job: submitted.job_id } }));
	}
	if (latest.status === 'failed') {
		throw new z.errors.Error(latest.error || 'The 3D model generation failed. Try again, or rephrase the prompt as one subject.', 'generation_failed', 422);
	}
	return generationFrom(latest, known);
};

module.exports = {
	key: 'generate_model',
	noun: '3D Model',
	display: {
		label: 'Generate 3D Model',
		description: 'Turns a text prompt into a textured 3D model (GLB). Returns the GLB when it is ready within the step, otherwise a job ID to follow.',
	},
	operation: {
		inputFields: [
			{
				key: 'prompt',
				label: 'Prompt',
				required: true,
				type: 'text',
				helpText: 'Describe one subject, 3 to 1000 characters, for example `a small wooden toy boat with a striped sail`.',
			},
			{
				key: 'tier',
				label: 'Quality',
				required: true,
				default: 'draft',
				choices: { draft: 'Draft (fast, low poly, free)', standard: 'Standard (2K textures)', high: 'High (maximum detail)' },
				helpText: 'Draft finishes fastest and is free. Standard and High take longer and may use account credits.',
			},
		],
		perform,
		outputFields: generationOutputFields,
		sample: samples.generation,
	},
};
