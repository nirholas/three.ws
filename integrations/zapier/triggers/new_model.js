'use strict';

// Polls the 3D model library (models saved with a page, a thumbnail and an ID),
// newest first. A finished generation lands here once it is saved, from the
// Forge page, the Save 3D Model to Library action, a fork or an upload.

const { ORIGIN, json, viewerUrl } = require('../lib/api');
const { modelOutputFields } = require('../lib/fields');
const samples = require('../lib/samples');

const withViewer = (m) => ({ ...m, viewerUrl: viewerUrl(m.model_url) });

const perform = async (z, bundle) => {
	const params = { limit: 100 };
	if (bundle.inputData.visibility) params.visibility = bundle.inputData.visibility;
	const response = await z.request({ url: `${ORIGIN}/api/avatars`, params });
	return (json(response).avatars || []).map(withViewer);
};

module.exports = {
	key: 'new_model',
	noun: '3D Model',
	display: {
		label: 'New 3D Model in Library',
		description: 'Triggers when a 3D model is saved to your three.ws library.',
	},
	operation: {
		inputFields: [
			{
				key: 'visibility',
				label: 'Visibility',
				choices: { private: 'Private', unlisted: 'Unlisted', public: 'Public' },
				helpText: 'Only trigger for 3D models with this visibility. Leave empty for all.',
			},
		],
		perform,
		outputFields: modelOutputFields,
		sample: withViewer(samples.model),
	},
};
