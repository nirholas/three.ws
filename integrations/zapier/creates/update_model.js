'use strict';

const { ORIGIN, json, compact, list, viewerUrl } = require('../lib/api');
const { modelOutputFields, modelIdField, visibilityChoices } = require('../lib/fields');
const samples = require('../lib/samples');

const perform = async (z, bundle) => {
	const { modelId, name, description, visibility, tags } = bundle.inputData;
	const patch = compact({ name, description, visibility, tags: list(tags) });
	if (Object.keys(patch).length === 0) {
		throw new z.errors.Error('Fill in at least one field to change: name, description, visibility or tags.', 'nothing_to_update', 400);
	}
	const body = json(await z.request({ url: `${ORIGIN}/api/avatars/${encodeURIComponent(modelId)}`, method: 'PATCH', body: patch }));
	return { ...body.avatar, viewerUrl: viewerUrl(body.avatar && body.avatar.model_url) };
};

module.exports = {
	key: 'update_model',
	noun: '3D Model',
	display: {
		label: 'Update 3D Model',
		description: 'Renames a 3D model in your library or changes its description, visibility or tags.',
	},
	operation: {
		inputFields: [
			modelIdField(),
			{ key: 'name', label: 'Name', helpText: 'The new name, up to 80 characters. Leave empty to keep the current one.' },
			{ key: 'description', label: 'Description', type: 'text', helpText: 'The new description. Leave empty to keep the current one.' },
			{ key: 'visibility', label: 'Visibility', choices: visibilityChoices, helpText: 'The new visibility. Leave empty to keep the current one.' },
			{ key: 'tags', label: 'Tags', list: true, helpText: 'Replaces every tag. Up to 20 tags of up to 40 characters each. Leave empty to keep the current tags.' },
		],
		perform,
		outputFields: modelOutputFields,
		sample: samples.model,
	},
};
