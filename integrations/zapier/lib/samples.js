'use strict';

// Every operation's sample, taken from what the app returned on the recorded
// production run (test/fixtures/live-run.json), cut down to the fields the
// operation declares as output. Zapier shows these in the Zap editor until a
// user's own data loads, and its review checks that each one covers the
// operation's output fields (test/definition.test.js does the same).

const AGENT_ID = '34ce6931-c3ff-4212-834a-c430fd2fee1d';
const GLB = 'https://three.ws/cdn/forge/479ca32889f6/3ddf10f4-1d26-48a9-9301-cab3ab31d830.glb';
const viewer = `https://three.ws/viewer?src=${encodeURIComponent(GLB)}`;

const agent = {
	id: AGENT_ID,
	name: 'Zapier review agent 2026-12-10T07:07',
	persona: 'A test agent created by the three.ws Zapier app review run.',
	systemPrompt: 'Answer in one short sentence.',
	model: null,
	temperature: 0.3,
	strategy: null,
	inferenceBudget: null,
	skills: ['greet', 'remember'],
	status: 'running',
	statusChangedAt: null,
	wallet: { solana: null, evm: null },
	avatarId: null,
	isPublic: true,
	url: `https://three.ws/agents/${AGENT_ID}`,
	createdAt: '2026-12-10T07:07:32.702Z',
	updatedAt: '2026-12-10T07:07:32.702Z',
};

const model = {
	id: '6a902c28-0947-401e-93af-20d3e254a426',
	slug: 'studio-eigvbi',
	name: 'Zapier review chair 2026-12-10T07:07',
	description: 'Saved by the three.ws Zapier app review run.',
	model_category: 'avatar',
	visibility: 'private',
	tags: ['zapier', 'review', 'chair'],
	source: 'studio',
	size_bytes: 1641696,
	model_url: null,
	thumbnail_url: null,
	viewerUrl: null,
	created_at: '2026-12-10T07:08:43.959Z',
	updated_at: '2026-12-10T07:08:44.422Z',
};

const generation = {
	jobId: 'f1.eyJwIjoiZ2NwIiwiayI6bnVsbCwidCI6ImV5SnRiMlJsSWpvaWRISmxiR3hwY3lJc0luUmhjMnRKWkNJNkltRmtZemMxWlRFNUxUTTBNREF0TkRRMk1TMWhOelV3TFRVM01UbGpaamM0TkRWbVpTSXNJbUpoYzJWVmNtd2lPaUpvZEhSd2N6b3ZMMjF2WkdWc0xYUnlaV3hzYVhNdGJIQTJOREpyTTJ0d1lTMTFZeTVoTG5KMWJpNWhjSEFpTENKeVpYTjFiSFJMWlhraU9pSnlaWE4xYkhSZloyTnpYM1Z5YkNKOSIsIngiOjE3OTc0OTEyNzZ9.wB9TuuFSdYtBnFSWe61Tzk4Bzz7qsgFAsZ_4sB-qphE',
	status: 'done',
	glbUrl: GLB,
	viewerUrl: viewer,
	previewImageUrl: 'https://three.ws/cdn/forge/refs/259f53e7-fe39-417b-b33b-c034f276175e.jpg',
	creationId: '3ddf10f4-1d26-48a9-9301-cab3ab31d830',
	backend: 'trellis_selfhost',
	tier: 'draft',
	prompt: 'a small marble chair with red accents',
	cached: false,
	error: null,
};

const run = {
	id: 'f4b842e5-1bfc-48e9-a040-0d63098227b6',
	agentId: AGENT_ID,
	goal: 'Reply with the single word ready.',
	status: 'completed',
	model: null,
	maxSteps: 2,
	stepCount: 2,
	spent: { creditsUsd: 0, usd: 0 },
	result: 'ready',
	error: null,
	summary: 'Completed after 1 model turn in 5s. Made no tool calls. Ran on free model lanes only, with no credit spend. Result: ready',
	source: 'api',
	automationId: null,
	createdAt: '2026-12-10T07:07:35.682Z',
	startedAt: '2026-12-10T07:07:36.051Z',
	finishedAt: '2026-12-10T07:07:40.671Z',
};

const RETRY_PROMPT =
	'Low-poly stylized wooden treasure chest, faceted geometry, flat-shaded surfaces. Rectangular base, hinged curved lid, front lock plate. Rich natural wood tones with visible faceted plank lines, simple golden metal hinges and lock. Clean cel-shaded art style, sharp edges, no ambient occlusion, no textures. Full subject in frame, centered, isolated on a plain neutral background, one camera angle, even studio lighting, no cropping, no motion blur, no text or watermark, no collage or multi-view grid, no second subject.';

module.exports = {
	agent,
	deletedAgent: { id: AGENT_ID, deleted: true },
	model,
	savedModel: { ...model, description: null, tags: ['zapier', 'review'], updated_at: '2026-12-10T07:08:43.959Z', viewUrl: `https://three.ws/avatars/${model.id}` },
	generation,
	reply: {
		id: 36,
		agentId: AGENT_ID,
		content: 'Hello! Great to chat.',
		model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
		provider: 'nvidia',
		usage: { inputTokens: 1079, outputTokens: 7, modelCalls: 1, estimated: false },
		costCredits: 0,
		freeTier: true,
		createdAt: '2026-12-10T07:07:34.997Z',
	},
	run,
	runFinished: run,
	agentMessage: {
		id: 36,
		agentId: AGENT_ID,
		role: 'assistant',
		content: 'Hello! Great to chat.',
		channel: 'api',
		model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
		createdAt: '2026-12-10T07:07:34.997Z',
	},
	newGeneration: {
		id: generation.creationId,
		title: 'A small marble chair with red accents',
		renamed: false,
		prompt: generation.prompt,
		previewImageUrl: 'https://three.ws/cdn/forge/479ca32889f6/3ddf10f4-1d26-48a9-9301-cab3ab31d830.jpg',
		glbUrl: GLB,
		webGlbUrl: 'https://three.ws/cdn/forge/479ca32889f6/3ddf10f4-1d26-48a9-9301-cab3ab31d830.web.glb',
		category: 'item',
		visibility: 'unlisted',
		exportable: true,
		modelUrl: `https://three.ws/m/${generation.creationId}`,
		viewerUrl: viewer,
		createdAt: '2026-12-10T07:07:56.200Z',
	},
	generationFailed: {
		id: 'f19b5cbc-969e-4d78-9f16-70e74a81811d',
		title: 'Low-poly stylized wooden treasure chest, faceted geometry, flat-shaded...',
		prompt: RETRY_PROMPT,
		previewImageUrl: null,
		status: 'failed',
		stalled: false,
		retryPrompt: RETRY_PROMPT,
		createdAt: '2026-12-08T06:45:24.912Z',
	},
	listAgent: { id: '3f3d27b8-096e-4456-b2a0-55fc03f3258e', name: 'My First Agent' },
	listModel: { id: model.id, name: model.name },
	listChatModel: { id: 'claude-sonnet-5', label: 'Claude Sonnet 5 (Anthropic)' },
	listStrategy: {
		id: 'conservative',
		name: 'Conservative',
		summary: 'A careful assistant that answers questions with sourced data, checks safety first, and only notifies you. No trading automations.',
	},
};
