'use strict';

const { ORIGIN, json, compact, list, viewerUrl } = require('../lib/api');
const { modelOutputFields, visibilityChoices } = require('../lib/fields');
const samples = require('../lib/samples');

const perform = async (z, bundle) => {
	const { glbUrl, name, visibility, tags, prompt } = bundle.inputData;
	const body = json(
		await z.request({
			url: `${ORIGIN}/api/avatars/from-forge`,
			method: 'POST',
			body: compact({ glb_url: glbUrl, name, visibility: visibility || 'private', tags: list(tags), source_prompt: prompt }),
		}),
	);
	return { ...body.avatar, viewerUrl: viewerUrl(body.avatar && body.avatar.model_url), viewUrl: body.view_url || null };
};

module.exports = {
	key: 'save_model',
	noun: '3D Model',
	display: {
		label: 'Save 3D Model to Library',
		description: 'Saves a generated GLB to your three.ws library so it gets a page, a thumbnail and an ID.',
	},
	operation: {
		inputFields: [
			{
				key: 'glbUrl',
				label: 'GLB URL',
				required: true,
				helpText: 'The public HTTPS URL of a GLB generated on three.ws, for example the GLB URL from Generate 3D Model.',
			},
			{ key: 'name', label: 'Name', required: true, helpText: 'The 3D model name, up to 80 characters.' },
			{
				key: 'visibility',
				label: 'Visibility',
				required: true,
				default: 'private',
				choices: visibilityChoices,
				helpText: 'Private models are visible only to you. Unlisted models open by link. Public models appear in the gallery.',
			},
			{ key: 'tags', label: 'Tags', list: true, helpText: 'Up to 20 tags of up to 40 characters each.' },
			{ key: 'prompt', label: 'Source Prompt', type: 'text', helpText: 'The prompt the model was generated from, kept with the model for reference.' },
		],
		perform,
		outputFields: [...modelOutputFields, { key: 'viewUrl', label: 'View URL' }],
		sample: samples.savedModel,
	},
};
