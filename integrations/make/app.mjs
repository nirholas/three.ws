// three.ws custom app for Make (make.com): the single source of truth.
//
// scripts/make-app.mjs pushes this object to Make through the Custom Apps API
// (POST/PUT /api/v2/sdk/apps/...), exports it as the per-section files Make's
// own tooling reads, and checks it against Make's review rules. Every module
// talks to the same public endpoints the rest of the platform documents:
//
//   GET  /api/v1/me                  connection test
//   /api/v1/agents[/:id[/messages]]  agents (docs/api-reference.md)
//   /api/v1/webhooks                 the Watch Events instant trigger
//   POST /api/forge, GET ?job=       text to 3D generation
//   /api/avatars[/:id|/from-forge]   the account's saved 3D models
//
// The IML here is the subset Make documents: `{{ }}` expressions with ==, !=,
// &&, || and the built-in functions ifempty, if, encodeURL, toCollection, omit.
// tests/make-app.test.js runs every module through integrations/make/tools/
// iml-runner.mjs against recorded responses, and tests/make-app-live.test.js
// runs them against production.

export const ORIGIN = 'https://three.ws';

// ── Shared interface fragments ─────────────────────────────────────────────

const agentInterface = [
	{ name: 'id', type: 'text', label: 'Agent ID' },
	{ name: 'name', type: 'text', label: 'Name' },
	{ name: 'persona', type: 'text', label: 'Persona' },
	{ name: 'systemPrompt', type: 'text', label: 'System prompt' },
	{ name: 'model', type: 'text', label: 'Model' },
	{ name: 'temperature', type: 'number', label: 'Temperature' },
	{ name: 'strategy', type: 'text', label: 'Strategy' },
	{
		name: 'inferenceBudget',
		type: 'collection',
		label: 'Inference budget',
		spec: [
			{ name: 'daily', type: 'number', label: 'Daily credits' },
			{ name: 'monthly', type: 'number', label: 'Monthly credits' },
			{
				name: 'exhausted',
				type: 'collection',
				label: 'Exhausted',
				spec: [
					{ name: 'window', type: 'text', label: 'Window' },
					{ name: 'at', type: 'date', label: 'At' },
				],
			},
		],
	},
	{ name: 'skills', type: 'array', label: 'Skills', spec: { type: 'text' } },
	{ name: 'status', type: 'text', label: 'Status' },
	{ name: 'statusChangedAt', type: 'date', label: 'Status changed at' },
	{
		name: 'wallet',
		type: 'collection',
		label: 'Wallet',
		spec: [
			{ name: 'solana', type: 'text', label: 'Solana address' },
			{ name: 'evm', type: 'text', label: 'EVM address' },
		],
	},
	{ name: 'avatarId', type: 'text', label: '3D model ID' },
	{ name: 'isPublic', type: 'boolean', label: 'Public' },
	{ name: 'url', type: 'url', label: 'Agent page' },
	{ name: 'createdAt', type: 'date', label: 'Created at' },
	{ name: 'updatedAt', type: 'date', label: 'Updated at' },
];

const modelInterface = [
	{ name: 'id', type: 'text', label: '3D model ID' },
	{ name: 'slug', type: 'text', label: 'Slug' },
	{ name: 'name', type: 'text', label: 'Name' },
	{ name: 'description', type: 'text', label: 'Description' },
	{ name: 'model_category', type: 'text', label: 'Category' },
	{ name: 'visibility', type: 'text', label: 'Visibility' },
	{ name: 'tags', type: 'array', label: 'Tags', spec: { type: 'text' } },
	{ name: 'source', type: 'text', label: 'Source' },
	{ name: 'content_type', type: 'text', label: 'Content type' },
	{ name: 'size_bytes', type: 'uinteger', label: 'Size (bytes)' },
	{ name: 'model_url', type: 'url', label: 'GLB URL' },
	{ name: 'thumbnail_url', type: 'url', label: 'Thumbnail URL' },
	{ name: 'usdz_url', type: 'url', label: 'USDZ URL' },
	{ name: 'view_count', type: 'uinteger', label: 'Views' },
	{ name: 'fork_count', type: 'uinteger', label: 'Forks' },
	{ name: 'agent_id', type: 'text', label: 'Agent ID' },
	{ name: 'created_at', type: 'date', label: 'Created at' },
	{ name: 'updated_at', type: 'date', label: 'Updated at' },
];

const generationInterface = [
	{ name: 'jobId', type: 'text', label: 'Job ID' },
	{ name: 'status', type: 'text', label: 'Status' },
	{ name: 'glbUrl', type: 'url', label: 'GLB URL' },
	{ name: 'viewerUrl', type: 'url', label: 'Viewer URL' },
	{ name: 'previewImageUrl', type: 'url', label: 'Preview image URL' },
	{ name: 'creationId', type: 'text', label: 'Creation ID' },
	{ name: 'backend', type: 'text', label: 'Backend' },
	{ name: 'tier', type: 'text', label: 'Tier' },
	{ name: 'prompt', type: 'text', label: 'Prompt' },
	{ name: 'cached', type: 'boolean', label: 'Served from cache' },
	{ name: 'error', type: 'text', label: 'Error' },
];

// ── Shared parameter fragments ─────────────────────────────────────────────

const agentIdParam = {
	name: 'agentId',
	type: 'select',
	label: 'Agent',
	required: true,
	options: 'rpc://listAgents',
	help: 'Select one of your agents, or map an agent ID.',
};

const modelIdParam = {
	name: 'modelId',
	type: 'select',
	label: '3D model',
	required: true,
	options: 'rpc://listModels',
	help: 'Select a 3D model from your library, or map a 3D model ID.',
};

const limitParam = (fallback, max) => ({
	name: 'limit',
	type: 'uinteger',
	label: 'Limit',
	default: fallback,
	validate: { min: 1, max },
	help: `The maximum number of results to return in one execution, up to ${max}.`,
});

const visibilityOptions = [
	{ label: 'Private', value: 'private' },
	{ label: 'Unlisted', value: 'unlisted' },
	{ label: 'Public', value: 'public' },
];

const tagsParam = {
	name: 'tags',
	type: 'array',
	label: 'Tags',
	spec: { type: 'text', label: 'Tag' },
	validate: { maxItems: 20 },
	help: 'Up to 20 tags of up to 40 characters each.',
};

// Agent settings shared by Create and Update. `required` differs for name.
const agentSettingsParams = (nameRequired) => [
	{
		name: 'name',
		type: 'text',
		label: 'Name',
		required: nameRequired,
		validate: { max: 80 },
		help: 'The agent name shown on its public page, up to 80 characters.',
	},
	{
		name: 'persona',
		type: 'text',
		label: 'Persona',
		multiline: true,
		validate: { max: 500 },
		help: 'A short public description of who the agent is, up to 500 characters.',
	},
	{
		name: 'systemPrompt',
		type: 'text',
		label: 'System prompt',
		multiline: true,
		validate: { max: 8000 },
		help: 'Private instructions the agent follows on every message, up to 8000 characters.',
	},
	{
		name: 'model',
		type: 'select',
		label: 'Model',
		options: 'rpc://listChatModels',
		help: 'The language model the agent runs on. Leave empty to use the platform default.',
	},
	{
		name: 'temperature',
		type: 'number',
		label: 'Temperature',
		validate: { min: 0, max: 2 },
		help: 'Sampling temperature from 0 to 2. Lower values give steadier answers.',
	},
	{
		name: 'skills',
		type: 'array',
		label: 'Skills',
		spec: { type: 'text', label: 'Skill ID' },
		validate: { maxItems: 30 },
		help: 'Up to 30 skill IDs, for example greet or remember.',
	},
	{
		name: 'strategy',
		type: 'select',
		label: 'Strategy',
		options: 'rpc://listStrategies',
		help: 'A preset that fills in skills, persona text and temperature you leave empty, and installs its default automations.',
	},
];

// ── Base ───────────────────────────────────────────────────────────────────

const errorMessage =
	'[{{statusCode}}] {{ifempty(body.error.message, ifempty(body.message, ifempty(body.error_description, ifempty(body.error, \'The three.ws API returned an error.\'))))}}';

export const base = {
	baseUrl: ORIGIN,
	headers: {
		authorization: 'Bearer {{connection.apiKey}}',
		'x-forge-client': 'make',
	},
	response: {
		error: {
			type: 'RuntimeError',
			message: errorMessage,
			400: { type: 'DataError', message: errorMessage },
			401: { type: 'InvalidAccessTokenError', message: errorMessage },
			403: { type: 'InvalidConfigurationError', message: errorMessage },
			404: { type: 'DataError', message: errorMessage },
			409: { type: 'DataError', message: errorMessage },
			422: { type: 'DataError', message: errorMessage },
			429: { type: 'RateLimitError', message: errorMessage },
			500: { type: 'ConnectionError', message: errorMessage },
			502: { type: 'ConnectionError', message: errorMessage },
			503: { type: 'ConnectionError', message: errorMessage },
			504: { type: 'ConnectionError', message: errorMessage },
		},
	},
	log: { sanitize: ['request.headers.authorization'] },
};

// ── Connection ─────────────────────────────────────────────────────────────

export const connection = {
	name: 'threews',
	type: 'apikey',
	label: 'three.ws',
	parameters: [
		{
			name: 'apiKey',
			type: 'password',
			label: 'API key',
			required: true,
			help: 'Create a key with the Connector preset at https://three.ws/dashboard/api-keys and paste the full key. The Connector preset can read and write your agents and 3D models and can never spend funds.',
		},
	],
	api: {
		url: `${ORIGIN}/api/v1/me`,
		method: 'GET',
		headers: { authorization: 'Bearer {{parameters.apiKey}}' },
		response: {
			uid: '{{body.data.userId}}',
			metadata: { type: 'text', value: '{{body.data.userId}}' },
			error: {
				type: 'InvalidAccessTokenError',
				message: errorMessage,
			},
		},
		log: { sanitize: ['request.headers.authorization'] },
	},
};

// ── Webhook (Watch Events) ─────────────────────────────────────────────────

export const webhook = {
	name: 'threewsevents',
	type: 'web',
	label: 'three.ws events',
	connection: connection.name,
	parameters: [
		{
			name: 'events',
			type: 'select',
			label: 'Events',
			multiple: true,
			required: true,
			options: 'rpc://listEventTypes',
			help: 'The events that start this scenario.',
		},
		{
			name: 'agentId',
			type: 'select',
			label: 'Agent',
			options: 'rpc://listAgents',
			help: 'Optional. Narrows the trigger to one agent, which then delivers only run.finished, automation.fired, message.received and approval.needed for that agent. Leave empty to hear every event on your account.',
		},
	],
	attach: {
		url: '/api/v1/webhooks',
		method: 'POST',
		body: {
			url: '{{webhook.url}}',
			events: '{{parameters.events}}',
			agentId: '{{parameters.agentId}}',
			description: 'Make scenario trigger',
		},
		response: { data: { externalHookId: '{{body.data.id}}' } },
	},
	detach: {
		url: '/api/v1/webhooks/{{webhook.externalHookId}}',
		method: 'DELETE',
	},
	api: { output: '{{body}}' },
};

// ── RPCs ───────────────────────────────────────────────────────────────────

export const rpcs = [
	{
		name: 'listAgents',
		label: 'List agents',
		api: {
			url: '/api/v1/agents',
			method: 'GET',
			qs: { limit: 100 },
			response: {
				iterate: '{{body.data}}',
				output: { label: '{{item.name}}', value: '{{item.id}}' },
				limit: 500,
			},
			pagination: { qs: { cursor: '{{body.meta.nextCursor}}' }, condition: '{{body.meta.hasMore}}' },
		},
	},
	{
		name: 'listModels',
		label: 'List 3D models',
		api: {
			url: '/api/avatars',
			method: 'GET',
			qs: { limit: 200 },
			response: {
				iterate: '{{body.avatars}}',
				output: { label: '{{item.name}}', value: '{{item.id}}' },
				limit: 1000,
			},
			pagination: { qs: { cursor: '{{body.next_cursor}}' }, condition: '{{body.next_cursor}}' },
		},
	},
	{
		name: 'listEventTypes',
		label: 'List event types',
		api: {
			url: '/api/v1/webhooks/events',
			method: 'GET',
			response: {
				iterate: '{{body.data.events}}',
				output: { label: '{{item.type}}', value: '{{item.type}}' },
				limit: 100,
			},
		},
	},
	{
		name: 'listChatModels',
		label: 'List agent models',
		api: {
			url: '/api/v1/models',
			method: 'GET',
			response: {
				iterate: { container: '{{body.agent_models}}', condition: '{{item.tools && item.available}}' },
				output: { label: '{{item.label}} ({{item.family}})', value: '{{item.id}}' },
				limit: 200,
			},
		},
	},
	{
		name: 'listStrategies',
		label: 'List strategies',
		api: {
			url: '/api/v1/strategies',
			method: 'GET',
			response: {
				iterate: '{{body.data}}',
				output: { label: '{{item.name}}', value: '{{item.id}}' },
				limit: 100,
			},
		},
	},
];

// ── Modules ────────────────────────────────────────────────────────────────

// Make types: 4 action, 9 search, 10 instant trigger, 12 universal.
const ACTION = 4;
const SEARCH = 9;
const INSTANT = 10;
const UNIVERSAL = 12;

// The viewer link for a finished GLB, empty until there is one.
const viewerUrl = (glb) => `{{if(${glb}, '${ORIGIN}/viewer?src=', '')}}{{if(${glb}, encodeURL(${glb}), '')}}`;

// A polled generation as the module outputs it; submit-time fields come from temp.
const generationOutput = {
	jobId: '{{temp.jobId}}',
	status: '{{body.status}}',
	glbUrl: '{{body.glb_url}}',
	viewerUrl: viewerUrl('body.glb_url'),
	previewImageUrl: '{{ifempty(body.preview_image_url, temp.previewImageUrl)}}',
	creationId: '{{ifempty(body.creation_id, temp.creationId)}}',
	backend: '{{ifempty(body.backend, temp.backend)}}',
	tier: '{{ifempty(body.tier, temp.tier)}}',
	prompt: '{{temp.prompt}}',
	cached: false,
	error: '{{body.error}}',
};

const failedGeneration = {
	condition: "{{body.status != 'failed'}}",
	type: 'RuntimeError',
	message: "{{ifempty(body.error, 'The 3D model generation failed.')}}",
};

export const modules = [
	{
		name: 'generateModel',
		typeId: ACTION,
		crud: 'create',
		label: 'Generate a 3D Model',
		description: 'Turns a text prompt into a textured 3D model (GLB).',
		connection: connection.name,
		parameters: [
			{
				name: 'prompt',
				type: 'text',
				label: 'Prompt',
				required: true,
				validate: { min: 3, max: 1000 },
				help: 'Describe one subject, for example a small wooden toy boat with a striped sail.',
			},
			{
				name: 'tier',
				type: 'select',
				label: 'Quality',
				default: 'draft',
				options: [
					{ label: 'Draft (fast, low poly)', value: 'draft' },
					{ label: 'Standard (2K textures)', value: 'standard' },
					{ label: 'High (maximum detail)', value: 'high' },
				],
				help: 'Draft finishes fastest. Standard and High take longer and may need account credits.',
			},
		],
		// Submit, then poll for up to about 25 seconds so a cached or quick job
		// returns its GLB in one step. A job still running after that returns its
		// job ID and status: finish it with Get a 3D Model Generation, or start a
		// scenario from Watch Events on forge.completed.
		api: [
			{
				url: '/api/forge',
				method: 'POST',
				body: { prompt: '{{parameters.prompt}}', tier: "{{ifempty(parameters.tier, 'draft')}}", path: 'image', aspect_ratio: '1:1' },
				response: {
					temp: {
						jobId: '{{body.job_id}}',
						status: '{{body.status}}',
						glbUrl: '{{body.glb_url}}',
						previewImageUrl: '{{body.preview_image_url}}',
						creationId: '{{body.creation_id}}',
						backend: '{{body.backend}}',
						tier: "{{ifempty(body.tier, ifempty(parameters.tier, 'draft'))}}",
						prompt: '{{parameters.prompt}}',
						cached: '{{body.cached == true}}',
					},
				},
			},
			{
				condition: {
					condition: "{{temp.status != 'done' && temp.status != 'failed'}}",
					default: {
						jobId: '{{temp.jobId}}',
						status: '{{temp.status}}',
						glbUrl: '{{temp.glbUrl}}',
						viewerUrl: viewerUrl('temp.glbUrl'),
						previewImageUrl: '{{temp.previewImageUrl}}',
						creationId: '{{temp.creationId}}',
						backend: '{{temp.backend}}',
						tier: '{{temp.tier}}',
						prompt: '{{temp.prompt}}',
						cached: '{{temp.cached}}',
					},
				},
				url: '/api/forge',
				method: 'GET',
				qs: { job: '{{temp.jobId}}' },
				repeat: {
					condition: "{{temp.status != 'done' && temp.status != 'failed'}}",
					delay: 3000,
					limit: 8,
				},
				response: {
					temp: { status: '{{body.status}}' },
					valid: failedGeneration,
					output: generationOutput,
				},
			},
		],
		interface: generationInterface,
		samples: {
			jobId: 'f1.eyJwIjoiZ2NwIn0.sample',
			status: 'done',
			glbUrl: `${ORIGIN}/cdn/forge/063bba73c280/1587ae10-6f80-4454-ae15-9faf8237130d.glb`,
			viewerUrl: `${ORIGIN}/viewer?src=https%3A%2F%2Fthree.ws%2Fcdn%2Fforge%2F063bba73c280%2F1587ae10-6f80-4454-ae15-9faf8237130d.glb`,
			creationId: '1587ae10-6f80-4454-ae15-9faf8237130d',
			backend: 'trellis_selfhost',
			tier: 'draft',
			prompt: 'a small wooden chair',
			cached: false,
		},
	},
	{
		name: 'getGeneration',
		typeId: ACTION,
		crud: 'read',
		label: 'Get a 3D Model Generation',
		description: 'Gets the status of a generation job, and its GLB once it is done.',
		connection: connection.name,
		parameters: [
			{
				name: 'jobId',
				type: 'text',
				label: 'Job ID',
				required: true,
				help: 'The job ID returned by Generate a 3D Model.',
			},
		],
		api: {
			url: '/api/forge',
			method: 'GET',
			qs: { job: '{{parameters.jobId}}' },
			response: {
				valid: failedGeneration,
				output: {
					jobId: '{{parameters.jobId}}',
					status: '{{body.status}}',
					glbUrl: '{{body.glb_url}}',
					viewerUrl: viewerUrl('body.glb_url'),
					previewImageUrl: '{{body.preview_image_url}}',
					creationId: '{{body.creation_id}}',
					backend: '{{body.backend}}',
					tier: '{{body.tier}}',
					error: '{{body.error}}',
				},
			},
		},
		interface: generationInterface,
		samples: {
			jobId: 'f1.eyJwIjoiZ2NwIn0.sample',
			status: 'done',
			glbUrl: `${ORIGIN}/cdn/forge/063bba73c280/1587ae10-6f80-4454-ae15-9faf8237130d.glb`,
			creationId: '1587ae10-6f80-4454-ae15-9faf8237130d',
			backend: 'trellis_selfhost',
			tier: 'draft',
		},
	},
	{
		name: 'listModels',
		typeId: SEARCH,
		label: 'List My 3D Models',
		description: 'Lists the 3D models saved in your three.ws library, newest first.',
		connection: connection.name,
		parameters: [
			{
				name: 'visibility',
				type: 'select',
				label: 'Visibility',
				options: visibilityOptions,
				help: 'Only return 3D models with this visibility. Leave empty for all.',
			},
			limitParam(10, 1000),
		],
		api: {
			url: '/api/avatars',
			method: 'GET',
			qs: { limit: 200, visibility: '{{parameters.visibility}}' },
			response: { iterate: '{{body.avatars}}', output: '{{item}}', limit: '{{parameters.limit}}' },
			pagination: { qs: { cursor: '{{body.next_cursor}}' }, condition: '{{body.next_cursor}}' },
		},
		interface: modelInterface,
	},
	{
		name: 'getModel',
		typeId: ACTION,
		crud: 'read',
		label: 'Get a 3D Model',
		description: 'Gets a 3D model from your library.',
		connection: connection.name,
		parameters: [modelIdParam],
		api: { url: '/api/avatars/{{parameters.modelId}}', method: 'GET', response: { output: '{{body.avatar}}' } },
		interface: modelInterface,
	},
	{
		name: 'saveModel',
		typeId: ACTION,
		crud: 'create',
		label: 'Save a 3D Model to My Library',
		description: 'Saves a generated GLB to your three.ws library so it gets a page, a thumbnail and an ID.',
		connection: connection.name,
		parameters: [
			{
				name: 'glbUrl',
				type: 'url',
				label: 'GLB URL',
				required: true,
				help: 'The public HTTPS URL of the GLB, for example the GLB URL from Generate a 3D Model.',
			},
			{
				name: 'name',
				type: 'text',
				label: 'Name',
				required: true,
				validate: { max: 80 },
				help: 'The 3D model name, up to 80 characters.',
			},
			{
				name: 'visibility',
				type: 'select',
				label: 'Visibility',
				default: 'private',
				options: visibilityOptions,
				help: 'Private models are visible only to you. Unlisted models open by link. Public models appear in the gallery.',
			},
			tagsParam,
			{
				name: 'prompt',
				type: 'text',
				label: 'Source prompt',
				help: 'The prompt the model was generated from, kept with the model for reference.',
			},
		],
		api: {
			url: '/api/avatars/from-forge',
			method: 'POST',
			body: {
				glb_url: '{{parameters.glbUrl}}',
				name: '{{parameters.name}}',
				visibility: "{{ifempty(parameters.visibility, 'private')}}",
				tags: '{{parameters.tags}}',
				source_prompt: '{{parameters.prompt}}',
			},
			response: { output: { avatar: '{{body.avatar}}', viewUrl: '{{body.view_url}}' } },
		},
		interface: [
			{ name: 'avatar', type: 'collection', label: '3D model', spec: modelInterface },
			{ name: 'viewUrl', type: 'url', label: 'View URL' },
		],
	},
	{
		name: 'updateModel',
		typeId: ACTION,
		crud: 'update',
		label: 'Update a 3D Model',
		description: 'Renames a 3D model or changes its description, visibility or tags.',
		connection: connection.name,
		parameters: [
			modelIdParam,
			{ name: 'name', type: 'text', label: 'Name', validate: { max: 80 }, help: 'The new name, up to 80 characters.' },
			{ name: 'description', type: 'text', label: 'Description', multiline: true, help: 'The new description.' },
			{ name: 'visibility', type: 'select', label: 'Visibility', options: visibilityOptions, help: 'The new visibility.' },
			tagsParam,
		],
		api: {
			url: '/api/avatars/{{parameters.modelId}}',
			method: 'PATCH',
			body: '{{omit(parameters, \'modelId\')}}',
			response: { output: '{{body.avatar}}' },
		},
		interface: modelInterface,
	},
	{
		name: 'listAgents',
		typeId: SEARCH,
		label: 'List Agents',
		description: 'Lists the agents on your account, newest first.',
		connection: connection.name,
		parameters: [limitParam(10, 500)],
		api: {
			url: '/api/v1/agents',
			method: 'GET',
			qs: { limit: 100 },
			response: { iterate: '{{body.data}}', output: '{{item}}', limit: '{{parameters.limit}}' },
			pagination: { qs: { cursor: '{{body.meta.nextCursor}}' }, condition: '{{body.meta.hasMore}}' },
		},
		interface: agentInterface,
	},
	{
		name: 'getAgent',
		typeId: ACTION,
		crud: 'read',
		label: 'Get an Agent',
		description: 'Gets an agent and its settings.',
		connection: connection.name,
		parameters: [agentIdParam],
		api: { url: '/api/v1/agents/{{parameters.agentId}}', method: 'GET', response: { output: '{{body.data}}' } },
		interface: agentInterface,
	},
	{
		name: 'createAgent',
		typeId: ACTION,
		crud: 'create',
		label: 'Create an Agent',
		description: 'Creates an agent with its own public page and custodial wallets.',
		connection: connection.name,
		parameters: agentSettingsParams(true),
		api: { url: '/api/v1/agents', method: 'POST', body: '{{parameters}}', response: { output: '{{body.data.agent}}' } },
		interface: agentInterface,
	},
	{
		name: 'updateAgent',
		typeId: ACTION,
		crud: 'update',
		label: 'Update an Agent',
		description: 'Changes an agent name, persona, prompt, model, skills or strategy. Fields you leave empty keep their value.',
		connection: connection.name,
		parameters: [agentIdParam, ...agentSettingsParams(false)],
		api: {
			url: '/api/v1/agents/{{parameters.agentId}}',
			method: 'PATCH',
			body: '{{omit(parameters, \'agentId\')}}',
			response: { output: '{{body.data}}' },
		},
		interface: agentInterface,
	},
	{
		name: 'deleteAgent',
		typeId: ACTION,
		crud: 'delete',
		label: 'Delete an Agent',
		description: 'Deletes an agent. Its automations stop and its open runs are cancelled.',
		connection: connection.name,
		parameters: [agentIdParam],
		api: { url: '/api/v1/agents/{{parameters.agentId}}', method: 'DELETE', response: { output: '{{body.data}}' } },
		interface: [
			{ name: 'id', type: 'text', label: 'Agent ID' },
			{ name: 'deleted', type: 'boolean', label: 'Deleted' },
		],
	},
	{
		name: 'sendMessage',
		typeId: ACTION,
		crud: 'create',
		label: 'Send a Message to an Agent',
		description: 'Sends a message to an agent and returns its reply.',
		connection: connection.name,
		parameters: [
			agentIdParam,
			{
				name: 'message',
				type: 'text',
				label: 'Message',
				required: true,
				multiline: true,
				help: 'What to say to the agent.',
			},
			{
				name: 'model',
				type: 'select',
				label: 'Model',
				options: 'rpc://listChatModels',
				help: 'Optional. Answers this one message with a different model than the agent default.',
			},
		],
		api: {
			url: '/api/v1/agents/{{parameters.agentId}}/messages',
			method: 'POST',
			body: { message: '{{parameters.message}}', model: '{{parameters.model}}', channel: 'api' },
			response: { output: '{{body.data}}' },
		},
		interface: [
			{ name: 'id', type: 'uinteger', label: 'Message ID' },
			{ name: 'role', type: 'text', label: 'Role' },
			{ name: 'content', type: 'text', label: 'Reply' },
			{ name: 'model', type: 'text', label: 'Model' },
			{ name: 'provider', type: 'text', label: 'Provider' },
			{
				name: 'usage',
				type: 'collection',
				label: 'Usage',
				spec: [
					{ name: 'inputTokens', type: 'uinteger', label: 'Input tokens' },
					{ name: 'outputTokens', type: 'uinteger', label: 'Output tokens' },
					{ name: 'modelCalls', type: 'uinteger', label: 'Model calls' },
					{ name: 'estimated', type: 'boolean', label: 'Estimated' },
				],
			},
			{ name: 'costCredits', type: 'number', label: 'Cost (credits)' },
			{ name: 'shortfallCredits', type: 'number', label: 'Shortfall (credits)' },
			{ name: 'freeTier', type: 'boolean', label: 'Free tier' },
			{
				name: 'toolCalls',
				type: 'array',
				label: 'Tool calls',
				spec: {
					type: 'collection',
					spec: [
						{ name: 'name', type: 'text', label: 'Tool' },
						{ name: 'arguments', type: 'any', label: 'Arguments' },
						{ name: 'ok', type: 'boolean', label: 'Succeeded' },
						{ name: 'blocked', type: 'boolean', label: 'Blocked' },
						{ name: 'reason', type: 'text', label: 'Blocked reason' },
						{ name: 'error', type: 'text', label: 'Error' },
						{ name: 'latencyMs', type: 'uinteger', label: 'Latency (ms)' },
					],
				},
			},
			{ name: 'channel', type: 'text', label: 'Channel' },
			{ name: 'createdAt', type: 'date', label: 'Created at' },
		],
	},
	{
		name: 'watchEvents',
		typeId: INSTANT,
		label: 'Watch Events',
		description: 'Starts a scenario when a three.ws event happens, such as a finished 3D model or a new agent message.',
		connection: connection.name,
		webhook: webhook.name,
		parameters: [],
		api: { output: '{{payload}}' },
		interface: [
			{ name: 'id', type: 'text', label: 'Event ID' },
			{ name: 'type', type: 'text', label: 'Event type' },
			{ name: 'created_at', type: 'date', label: 'Created at' },
			{
				name: 'data',
				type: 'collection',
				label: 'Data',
				spec: [
					{ name: 'id', type: 'text', label: 'ID' },
					{ name: 'agent_id', type: 'text', label: 'Agent ID' },
					{ name: 'name', type: 'text', label: 'Name' },
					{ name: 'status', type: 'text', label: 'Status' },
					{ name: 'prompt', type: 'text', label: 'Prompt' },
					{ name: 'glb_url', type: 'url', label: 'GLB URL' },
					{ name: 'preview_image_url', type: 'url', label: 'Preview image URL' },
					{ name: 'backend', type: 'text', label: 'Backend' },
					{ name: 'tier', type: 'text', label: 'Tier' },
					{ name: 'error', type: 'text', label: 'Error' },
					{ name: 'url', type: 'url', label: 'URL' },
				],
			},
		],
	},
	{
		name: 'makeApiCall',
		typeId: UNIVERSAL,
		label: 'Make an API Call',
		description: 'Performs an arbitrary authorized call to the three.ws API.',
		connection: connection.name,
		parameters: [
			{
				name: 'url',
				type: 'text',
				label: 'URL',
				required: true,
				help: 'Enter a path relative to https://three.ws, for example /api/v1/agents. See https://three.ws/docs/api-reference for every endpoint.',
			},
			{
				name: 'method',
				type: 'select',
				label: 'Method',
				required: true,
				default: 'GET',
				options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ label: m, value: m })),
				help: 'The HTTP method to use.',
			},
			{
				name: 'headers',
				type: 'array',
				label: 'Headers',
				default: [{ key: 'Content-Type', value: 'application/json' }],
				spec: [
					{ name: 'key', type: 'text', label: 'Key' },
					{ name: 'value', type: 'text', label: 'Value' },
				],
				help: 'You do not need to add the authorization header. It is added for you.',
			},
			{
				name: 'qs',
				type: 'array',
				label: 'Query string',
				spec: [
					{ name: 'key', type: 'text', label: 'Key' },
					{ name: 'value', type: 'text', label: 'Value' },
				],
				help: 'Query parameters to add to the URL.',
			},
			{ name: 'body', type: 'any', label: 'Body', help: 'Enter the request body, for example a JSON object.' },
		],
		api: {
			// Always a path on three.ws. Make skips baseUrl for an absolute URL but
			// still sends the base authorization header, so a pasted
			// https://other.host/ would carry the key off-site; the forced leading
			// slash turns it into a path on three.ws instead.
			url: "{{if(substring(parameters.url, 0, 1) == '/', '', '/')}}{{parameters.url}}",
			method: '{{parameters.method}}',
			headers: "{{toCollection(parameters.headers, 'key', 'value')}}",
			qs: "{{toCollection(parameters.qs, 'key', 'value')}}",
			body: '{{parameters.body}}',
			type: 'text',
			response: { output: { body: '{{body}}', headers: '{{headers}}', statusCode: '{{statusCode}}' } },
		},
		interface: [
			{ name: 'body', type: 'any', label: 'Body' },
			{ name: 'headers', type: 'collection', label: 'Headers' },
			{ name: 'statusCode', type: 'number', label: 'Status code' },
		],
	},
];

export const groups = [
	{ label: '3D models', modules: ['generateModel', 'getGeneration', 'saveModel', 'getModel', 'updateModel', 'listModels'] },
	{ label: 'Agents', modules: ['createAgent', 'getAgent', 'updateAgent', 'deleteAgent', 'sendMessage', 'listAgents'] },
	{ label: 'Triggers', modules: ['watchEvents'] },
	{ label: 'Other', modules: ['makeApiCall'] },
];

export const app = {
	name: 'three-ws',
	label: 'three.ws',
	description: 'Generate 3D models from text, manage your 3D model library, and create and talk to AI agents.',
	theme: '#7c5cff',
	language: 'en',
};

export default { app, base, connection, webhook, rpcs, modules, groups };
