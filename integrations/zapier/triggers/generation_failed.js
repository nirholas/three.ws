'use strict';

// Polls the account's generations that ended without a model: failed outright,
// or stalled past the point a lane will pick them up again. The retry prompt is
// the text to send back to Generate 3D Model (null when the job came from an
// image or rig pipeline rather than typed words).

const { ORIGIN, json } = require('../lib/api');

const perform = async (z, bundle) => {
	const response = await z.request({ url: `${ORIGIN}/api/forge/mine`, params: { limit: 1, include: 'unfinished' } });
	const wantStalled = bundle.inputData.includeStalled !== false && bundle.inputData.includeStalled !== 'false';
	return (json(response).unfinished || []).filter((u) => u.status === 'failed' || (wantStalled && u.stalled));
};

module.exports = {
	key: 'generation_failed',
	noun: 'Failed Generation',
	display: {
		label: '3D Model Generation Failed',
		description: 'Triggers when a 3D model generation on your account fails or stalls.',
	},
	operation: {
		inputFields: [
			{
				key: 'includeStalled',
				label: 'Include Stalled Generations',
				type: 'boolean',
				default: 'true',
				helpText: 'Also trigger for generations that stopped making progress and will not finish on their own.',
			},
		],
		perform,
		outputFields: [
			{ key: 'id', label: 'Creation ID' },
			{ key: 'title', label: 'Title' },
			{ key: 'prompt', label: 'Prompt' },
			{ key: 'status', label: 'Status' },
			{ key: 'stalled', label: 'Stalled', type: 'boolean' },
			{ key: 'retryPrompt', label: 'Retry Prompt' },
			{ key: 'previewImageUrl', label: 'Preview Image URL' },
			{ key: 'createdAt', label: 'Created At', type: 'datetime' },
		],
		sample: {
			id: 'f19b5cbc-969e-4d78-9f16-70e74a81811d',
			title: 'Low-poly stylized wooden treasure chest, faceted geometry, flat-shaded...',
			prompt: 'Low-poly stylized wooden treasure chest, faceted geometry, flat-shaded surfaces.',
			previewImageUrl: null,
			status: 'failed',
			stalled: false,
			retryPrompt: 'Low-poly stylized wooden treasure chest, faceted geometry, flat-shaded surfaces.',
			createdAt: '2026-12-08T07:30:12.000Z',
		},
	},
};
