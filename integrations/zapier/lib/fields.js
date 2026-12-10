'use strict';

// Output fields, input fields and samples shared by more than one trigger,
// action or search. Samples are real production records from the QA account
// (integrations/zapier/test/fixtures/live-run.json), so what a user sees while
// mapping a Zap is what the API really returns.

const { ORIGIN } = require('./api');

// ── Agents ───────────────────────────────────────────────────────────────────

const agentOutputFields = [
	{ key: 'id', label: 'Agent ID' },
	{ key: 'name', label: 'Name' },
	{ key: 'persona', label: 'Persona' },
	{ key: 'systemPrompt', label: 'System Prompt' },
	{ key: 'model', label: 'Model' },
	{ key: 'temperature', label: 'Temperature', type: 'number' },
	{ key: 'strategy', label: 'Strategy' },
	{ key: 'skills[]', label: 'Skills' },
	{ key: 'status', label: 'Status' },
	{ key: 'wallet__solana', label: 'Solana Wallet Address' },
	{ key: 'wallet__evm', label: 'EVM Wallet Address' },
	{ key: 'avatarId', label: '3D Model ID' },
	{ key: 'isPublic', label: 'Public', type: 'boolean' },
	{ key: 'url', label: 'Agent Page URL' },
	{ key: 'createdAt', label: 'Created At', type: 'datetime' },
	{ key: 'updatedAt', label: 'Updated At', type: 'datetime' },
];

const agentSample = {
	id: '3f3d27b8-096e-4456-b2a0-55fc03f3258e',
	name: 'My First Agent',
	persona: 'A friendly starter agent. Edit the personality and attach a 3D avatar and it goes live immediately.',
	systemPrompt: null,
	model: null,
	temperature: null,
	strategy: null,
	inferenceBudget: null,
	skills: [],
	status: 'running',
	statusChangedAt: null,
	wallet: { solana: null, evm: null },
	avatarId: null,
	isPublic: true,
	url: `${ORIGIN}/agents/3f3d27b8-096e-4456-b2a0-55fc03f3258e`,
	createdAt: '2026-12-08T06:10:49.772Z',
	updatedAt: '2026-12-08T06:10:49.772Z',
};

const agentIdField = (extra = {}) => ({
	key: 'agentId',
	label: 'Agent',
	required: true,
	dynamic: 'list_agents.id.name',
	helpText: 'Pick one of your three.ws agents, or map an agent ID from an earlier step.',
	...extra,
});

// Settings shared by Create Agent and Update Agent. Only `name` differs.
const agentSettingsFields = (nameRequired) => [
	{
		key: 'name',
		label: 'Name',
		required: nameRequired,
		helpText: 'The agent name shown on its public page, up to 80 characters.',
	},
	{
		key: 'persona',
		label: 'Persona',
		type: 'text',
		helpText: 'A short public description of who the agent is, up to 500 characters.',
	},
	{
		key: 'systemPrompt',
		label: 'System Prompt',
		type: 'text',
		helpText: 'Private instructions the agent follows on every message, up to 8000 characters.',
	},
	{
		key: 'model',
		label: 'Model',
		dynamic: 'list_chat_models.id.label',
		helpText: 'The language model the agent runs on. Leave empty to use the platform default.',
	},
	{
		key: 'temperature',
		label: 'Temperature',
		type: 'number',
		helpText: 'Sampling temperature from 0 to 2. Lower values give steadier answers.',
	},
	{
		key: 'skills',
		label: 'Skills',
		list: true,
		helpText: 'Up to 30 skill IDs, for example `greet` or `remember`.',
	},
	{
		key: 'strategy',
		label: 'Strategy',
		dynamic: 'list_strategies.id.name',
		helpText: 'A preset that fills in the skills, persona and temperature you leave empty, and installs its default automations.',
	},
];

// ── 3D models in the library (/api/avatars) ──────────────────────────────────

const modelOutputFields = [
	{ key: 'id', label: '3D Model ID' },
	{ key: 'slug', label: 'Slug' },
	{ key: 'name', label: 'Name' },
	{ key: 'description', label: 'Description' },
	{ key: 'model_category', label: 'Category' },
	{ key: 'visibility', label: 'Visibility' },
	{ key: 'tags[]', label: 'Tags' },
	{ key: 'source', label: 'Source' },
	{ key: 'size_bytes', label: 'Size (Bytes)', type: 'integer' },
	{ key: 'model_url', label: 'GLB URL' },
	{ key: 'thumbnail_url', label: 'Thumbnail URL' },
	{ key: 'viewerUrl', label: 'Viewer URL' },
	{ key: 'created_at', label: 'Created At', type: 'datetime' },
	{ key: 'updated_at', label: 'Updated At', type: 'datetime' },
];

const modelIdField = (extra = {}) => ({
	key: 'modelId',
	label: '3D Model',
	required: true,
	dynamic: 'list_models.id.name',
	helpText: 'Pick a 3D model from your three.ws library, or map a 3D model ID from an earlier step.',
	...extra,
});

const visibilityChoices = { private: 'Private', unlisted: 'Unlisted', public: 'Public' };

// ── Generations (/api/forge) ─────────────────────────────────────────────────

const generationOutputFields = [
	{ key: 'jobId', label: 'Job ID' },
	{ key: 'status', label: 'Status' },
	{ key: 'glbUrl', label: 'GLB URL' },
	{ key: 'viewerUrl', label: 'Viewer URL' },
	{ key: 'previewImageUrl', label: 'Preview Image URL' },
	{ key: 'creationId', label: 'Creation ID' },
	{ key: 'backend', label: 'Backend' },
	{ key: 'tier', label: 'Quality' },
	{ key: 'prompt', label: 'Prompt' },
	{ key: 'cached', label: 'Served From Cache', type: 'boolean' },
	{ key: 'error', label: 'Error' },
];

/** One forge job response as every generation step outputs it. */
const generationFrom = (body, extra = {}) => {
	const glbUrl = body.glb_url || null;
	return {
		jobId: body.job_id || extra.jobId || null,
		status: body.status || null,
		glbUrl,
		viewerUrl: glbUrl ? `${ORIGIN}/viewer?src=${encodeURIComponent(glbUrl)}` : null,
		previewImageUrl: body.preview_image_url || extra.previewImageUrl || null,
		creationId: body.creation_id || extra.creationId || null,
		backend: body.backend || extra.backend || null,
		tier: body.tier || extra.tier || null,
		prompt: extra.prompt || body.prompt || null,
		cached: body.cached === true || extra.cached === true,
		error: body.error || null,
	};
};

module.exports = {
	agentOutputFields,
	agentSample,
	agentIdField,
	agentSettingsFields,
	modelOutputFields,
	modelIdField,
	visibilityChoices,
	generationOutputFields,
	generationFrom,
};
