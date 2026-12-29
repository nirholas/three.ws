import type { INodeProperties } from 'n8n-workflow';

const show = (resource: string, operation: string[]) => ({
	show: { resource: [resource], operation },
});

const waitFields = (
	resource: string,
	operation: string[],
	defaultTimeout: number,
): INodeProperties[] => [
	{
		displayName: 'Wait for Completion',
		name: 'wait',
		type: 'boolean',
		default: true,
		description:
			'Whether to wait for the model to finish rendering. Turn off to get the job ID at once and collect the model later with the Job > Get operation.',
		displayOptions: show(resource, operation),
	},
	{
		displayName: 'Timeout (Seconds)',
		name: 'timeoutSeconds',
		type: 'number',
		typeOptions: { minValue: 30, maxValue: 1800 },
		default: defaultTimeout,
		description:
			'How long to wait for the model before stopping. The job keeps running on three.ws either way.',
		displayOptions: { show: { resource: [resource], operation, wait: [true] } },
	},
];

const glbUrlField = (operation: string[], description: string): INodeProperties => ({
	displayName: 'Model URL',
	name: 'glbUrl',
	type: 'string',
	default: '',
	required: true,
	placeholder: 'e.g. https://three.ws/cdn/forge/abc/model.glb',
	description,
	displayOptions: show('model', operation),
});

export const resourceProperty: INodeProperties = {
	displayName: 'Resource',
	name: 'resource',
	type: 'options',
	noDataExpression: true,
	options: [
		{
			name: 'Asset',
			value: 'asset',
			description: 'Ready-made CC0 props, rigged characters and motion clips',
		},
		{ name: 'Avatar', value: 'avatar', description: 'Rigged, animation-ready characters' },
		{ name: 'Job', value: 'job', description: 'A 3D generation that is still rendering' },
		{ name: 'Model', value: 'model', description: 'Textured 3D models (GLB)' },
	],
	default: 'model',
};

export const operationProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['model'] } },
		options: [
			{
				name: 'Generate',
				value: 'generate',
				description: 'Generate a textured 3D model from a text prompt with Forge',
				action: 'Generate model from text',
			},
			{
				name: 'Generate From Image',
				value: 'generateFromImage',
				description: 'Reconstruct a textured 3D model from a reference image URL',
				action: 'Generate model from image',
			},
			{
				name: 'Inspect',
				value: 'inspect',
				description: 'Validate a model, read its geometry stats and render it from chosen angles',
				action: 'Inspect model',
			},
			{
				name: 'Refine',
				value: 'refine',
				description: 'Make a new version of a model by describing a change in words',
				action: 'Refine model',
			},
			{
				name: 'Rig',
				value: 'rig',
				description: 'Add a humanoid skeleton and skin weights to a static model',
				action: 'Rig model',
			},
		],
		default: 'generate',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['avatar'] } },
		options: [
			{
				name: 'Generate',
				value: 'generate',
				description: 'Generate a rigged, animation-ready avatar from text or a reference image',
				action: 'Generate rigged avatar',
			},
		],
		default: 'generate',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['job'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				description: 'Get the status of a generation job, or its model once it is done',
				action: 'Get job',
			},
		],
		default: 'get',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['asset'] } },
		options: [
			{
				name: 'Get',
				value: 'get',
				description: 'Get one catalog asset with its license and download links',
				action: 'Get asset',
			},
			{
				name: 'Get Embed Code',
				value: 'getEmbedCode',
				description: 'Get paste-ready code that renders an asset on any website',
				action: 'Get embed code for asset',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: 'Search the catalog of ready-made assets',
				action: 'Get many assets',
			},
		],
		default: 'getAll',
	},
];

const modelFields: INodeProperties[] = [
	{
		displayName: 'Prompt',
		name: 'prompt',
		type: 'string',
		typeOptions: { rows: 2 },
		default: '',
		required: true,
		placeholder: 'e.g. a small wooden chair',
		description: 'Describe one object, character or creature',
		displayOptions: show('model', ['generate']),
	},
	{
		displayName: 'Quality Tier',
		name: 'tier',
		type: 'options',
		options: [
			{ name: 'Draft (Fast, Low Poly)', value: 'draft' },
			{ name: 'High (Maximum Detail)', value: 'high' },
			{ name: 'Standard (2K Textures)', value: 'standard' },
		],
		default: 'draft',
		displayOptions: show('model', ['generate']),
	},
	...waitFields('model', ['generate'], 1200),
	{
		displayName: 'Image URL',
		name: 'imageUrl',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. https://example.com/sneaker.png',
		description: 'Public http(s) URL of a picture of one object on a plain background',
		displayOptions: show('model', ['generateFromImage']),
	},
	...waitFields('model', ['generateFromImage'], 1200),
	glbUrlField(
		['refine'],
		"URL of the model to change, such as the 'glbUrl' an earlier operation returned",
	),
	{
		displayName: 'Instruction',
		name: 'instruction',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. make it metallic',
		description: 'The change to make, in plain language',
		displayOptions: show('model', ['refine']),
	},
	{
		displayName: 'Additional Fields',
		name: 'refineFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: show('model', ['refine']),
		options: [
			{
				displayName: 'Original Prompt',
				name: 'parentPrompt',
				type: 'string',
				default: '',
				description:
					'The prompt that produced the model, so the change builds on it instead of starting over',
			},
			{
				displayName: 'Change Type',
				name: 'mode',
				type: 'options',
				options: [
					{
						name: 'Automatic',
						value: 'auto',
						description:
							'Let three.ws decide from the wording whether the surface or the shape changes',
					},
					{
						name: 'Surface Only',
						value: 'look',
						description: 'Restyle materials and colors and keep the mesh',
					},
					{
						name: 'New Shape',
						value: 'shape',
						description: 'Generate a new mesh that applies the change',
					},
					{
						name: 'Variation',
						value: 'variation',
						description: 'Another take on the same prompt with a new seed',
					},
				],
				default: 'auto',
			},
		],
	},
	glbUrlField(['rig'], 'URL of a static humanoid GLB to rig'),
	...waitFields('model', ['rig'], 600),
	glbUrlField(['inspect'], 'Public http(s) URL of the .glb or .gltf file to check'),
	{
		displayName: 'Views',
		name: 'views',
		type: 'multiOptions',
		options: [
			{ name: 'Back', value: 'back' },
			{ name: 'Bottom', value: 'bottom' },
			{ name: 'Front', value: 'front' },
			{ name: 'Side', value: 'side' },
			{ name: 'Three-Quarter', value: 'three-quarter' },
			{ name: 'Top', value: 'top' },
		],
		default: ['three-quarter'],
		description:
			'Angles to render as PNG images. Leave empty to only read the stats and validation report.',
		displayOptions: show('model', ['inspect']),
	},
	{
		displayName: 'Image Size (Pixels)',
		name: 'size',
		type: 'number',
		typeOptions: { minValue: 128, maxValue: 1024 },
		default: 512,
		description: 'Width and height of each square image',
		displayOptions: show('model', ['inspect']),
	},
	{
		displayName: 'Put Images in Field',
		name: 'binaryPropertyPrefix',
		type: 'string',
		default: 'view',
		description:
			"Prefix of the binary fields that hold the rendered images, one per view (for example 'view_front')",
		displayOptions: show('model', ['inspect']),
	},
];

const avatarFields: INodeProperties[] = [
	{
		displayName: 'Source',
		name: 'source',
		type: 'options',
		options: [
			{ name: 'Text Prompt', value: 'prompt' },
			{ name: 'Reference Image', value: 'image' },
		],
		default: 'prompt',
		displayOptions: show('avatar', ['generate']),
	},
	{
		displayName: 'Prompt',
		name: 'prompt',
		type: 'string',
		typeOptions: { rows: 2 },
		default: '',
		required: true,
		placeholder: 'e.g. a friendly cartoon astronaut',
		description: 'Describe one character standing upright',
		displayOptions: { show: { resource: ['avatar'], operation: ['generate'], source: ['prompt'] } },
	},
	{
		displayName: 'Image URL',
		name: 'imageUrl',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. https://example.com/character.png',
		description: 'Public http(s) URL of a full-body picture of one character',
		displayOptions: { show: { resource: ['avatar'], operation: ['generate'], source: ['image'] } },
	},
	{
		displayName: 'Timeout (Seconds)',
		name: 'timeoutSeconds',
		type: 'number',
		typeOptions: { minValue: 120, maxValue: 3600 },
		default: 1800,
		description: 'How long to wait for the mesh and its skeleton before stopping',
		displayOptions: show('avatar', ['generate']),
	},
];

const jobFields: INodeProperties[] = [
	{
		displayName: 'Job ID',
		name: 'jobId',
		type: 'string',
		default: '',
		required: true,
		description: "The 'jobId' a generation operation returned while its model was still rendering",
		placeholder: 'e.g. 0b8f6c1e-2d4a-4f7e-9a31-5c6d7e8f9a0b',
		displayOptions: show('job', ['get']),
	},
];

const assetFields: INodeProperties[] = [
	{
		displayName: 'Search Query',
		name: 'query',
		type: 'string',
		default: '',
		placeholder: 'e.g. wooden chair',
		description:
			'Words to match in titles, tags and categories. Every word must match, so start broad.',
		displayOptions: show('asset', ['getAll']),
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: show('asset', ['getAll']),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: ['asset'], operation: ['getAll'], returnAll: [false] } },
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: show('asset', ['getAll']),
		options: [
			{
				displayName: 'Category',
				name: 'category',
				type: 'string',
				default: '',
				placeholder: 'e.g. furniture',
				description: "Exact category, as listed in an asset's categories",
			},
			{
				displayName: 'Kind',
				name: 'kind',
				type: 'options',
				options: [
					{ name: 'Animation', value: 'animation', description: 'Retargetable motion clips' },
					{ name: 'Character', value: 'character', description: 'Rigged humanoid characters' },
					{ name: 'Object', value: 'object', description: 'CC0 props and objects' },
				],
				default: 'object',
			},
			{
				displayName: 'Tag',
				name: 'tag',
				type: 'string',
				default: '',
				placeholder: 'e.g. wood',
				description: "Exact tag, as listed in an asset's tags",
			},
		],
	},
	{
		displayName: 'Asset ID',
		name: 'assetId',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. object:adjustable_wrench',
		description: 'The ID of an asset, as returned by the Get Many operation',
		displayOptions: show('asset', ['get', 'getEmbedCode']),
	},
	{
		displayName: 'Framework',
		name: 'framework',
		type: 'options',
		options: [
			{ name: 'Agent-3D Web Component', value: 'agent-3d' },
			{ name: 'All Available', value: 'all' },
			{ name: 'Model-Viewer', value: 'model-viewer' },
			{ name: 'React', value: 'react' },
			{ name: 'Three.js', value: 'three' },
		],
		default: 'model-viewer',
		displayOptions: show('asset', ['getEmbedCode']),
	},
	{
		displayName: 'Simplify',
		name: 'simplify',
		type: 'boolean',
		default: true,
		description: 'Whether to return a simplified version of the response instead of the raw data',
		displayOptions: show('asset', ['get', 'getAll']),
	},
];

export const optionsProperty: INodeProperties = {
	displayName: 'Options',
	name: 'options',
	type: 'collection',
	placeholder: 'Add Option',
	default: {},
	options: [
		{
			displayName: 'API Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://three.ws',
			description: 'Point the node at a self-hosted three.ws API',
		},
	],
};

export const fieldProperties: INodeProperties[] = [
	...modelFields,
	...avatarFields,
	...jobFields,
	...assetFields,
];
