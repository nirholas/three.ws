'use strict';

const { ORIGIN, json, allModels, viewerUrl } = require('../lib/api');
const { modelOutputFields } = require('../lib/fields');
const samples = require('../lib/samples');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const withViewer = (m) => ({ ...m, viewerUrl: viewerUrl(m.model_url) });

const perform = async (z, bundle) => {
	const query = String(bundle.inputData.query || '').trim();
	if (UUID.test(query)) {
		try {
			return [withViewer(json(await z.request({ url: `${ORIGIN}/api/avatars/${query}` })).avatar)];
		} catch (err) {
			if (err && err.status === 404) return [];
			throw err;
		}
	}
	const wanted = query.toLowerCase();
	return (await allModels(z))
		.filter((m) => String(m.name || '').trim().toLowerCase() === wanted || String(m.slug || '').toLowerCase() === wanted)
		.map(withViewer);
};

module.exports = {
	key: 'find_model',
	noun: '3D Model',
	display: {
		label: 'Find 3D Model in Library',
		description: 'Finds a 3D model in your three.ws library by its exact name, slug or ID.',
	},
	operation: {
		inputFields: [
			{
				key: 'query',
				label: 'Name, Slug or ID',
				required: true,
				helpText: 'The 3D model\'s exact name (case does not matter), its slug, or its 3D model ID.',
			},
		],
		perform,
		outputFields: modelOutputFields,
		sample: samples.model,
	},
};
