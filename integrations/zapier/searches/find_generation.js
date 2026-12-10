'use strict';

const { ORIGIN, json } = require('../lib/api');
const { generationOutputFields, generationFrom } = require('../lib/fields');
const samples = require('../lib/samples');

// A job ID that does not decode, or a job the platform no longer knows, is a
// clean "not found" rather than an error, as Zapier expects of a search.
const NOT_FOUND = new Set(['invalid_job', 'job_not_found', 'not_found', 'http_404']);

const perform = async (z, bundle) => {
	const jobId = String(bundle.inputData.jobId || '').trim();
	try {
		const body = json(await z.request({ url: `${ORIGIN}/api/forge`, params: { job: jobId } }));
		return [generationFrom(body, { jobId })];
	} catch (err) {
		if (err && (NOT_FOUND.has(err.code) || err.status === 404)) return [];
		throw err;
	}
};

module.exports = {
	key: 'find_generation',
	noun: '3D Model Generation',
	display: {
		label: 'Find 3D Model Generation',
		description: 'Finds a 3D model generation by job ID and returns its status, and its GLB once it is done.',
	},
	operation: {
		inputFields: [
			{ key: 'jobId', label: 'Job ID', required: true, helpText: 'The Job ID returned by Generate 3D Model.' },
		],
		perform,
		outputFields: generationOutputFields,
		sample: samples.generation,
	},
};
