'use strict';

// The one scenario both suites run: every trigger, action, search and dropdown,
// the connection test, a bad key, and the not-found and error cases. It is the
// set of runs Zapier's review asks to see for each step.
//
// `call(kind, key, inputData)` runs one step: kind is 'auth', 'trigger',
// 'create' or 'search'. live.test.js gives it Zapier's own app tester against
// https://three.ws; replay.test.js gives it the recorded responses of that run.
// `wait(ms)` sleeps between polls when live and returns at once in replay.

// A prompt Forge has not cached, so Generate 3D Model and Find 3D Model
// Generation follow a real job. It comes from the run's timestamp, so the
// replay of a recorded run asks for the same prompt the live run did.
const OBJECTS = ['chair', 'stool', 'lamp', 'teapot', 'bench', 'clock', 'vase', 'lantern', 'kettle', 'birdhouse', 'bookshelf', 'mailbox', 'watering can', 'rocking horse', 'treasure chest', 'toy boat'];
const MATERIALS = ['wooden', 'brass', 'ceramic', 'wicker', 'cast iron', 'marble', 'copper', 'bamboo', 'porcelain', 'oak', 'pewter', 'terracotta'];
const COLORS = ['red', 'teal', 'mustard', 'navy', 'sage', 'coral', 'ivory', 'plum', 'olive', 'slate'];
const promptFor = (stamp) => {
	let h = 2166136261; // FNV-1a, so one minute apart picks a different combination
	for (const c of stamp) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
	const pick = (list) => {
		const item = list[h % list.length];
		h = Math.floor(h / list.length);
		return item;
	};
	return `a small ${pick(MATERIALS)} ${pick(OBJECTS)} with ${pick(COLORS)} accents`;
};
const MAX_JOB_POLLS = 60; // 60 polls 5 s apart: 5 minutes for a draft generation
const MAX_RUN_POLLS = 24; // 24 polls 5 s apart: 2 minutes for a two-step run

const expectReject = async (promise) => {
	try {
		await promise;
	} catch (err) {
		return err;
	}
	throw new Error('expected the step to fail, and it succeeded');
};

async function runScenario({ call, wait, stamp }) {
	const steps = {};
	const name = `Zapier review agent ${stamp}`;
	const prompt = promptFor(stamp);

	steps.auth = await call('auth');
	steps.listAgents = await call('trigger', 'list_agents', {});
	steps.listChatModels = await call('trigger', 'list_chat_models', {});
	steps.listStrategies = await call('trigger', 'list_strategies', {});

	// Agents
	steps.createAgent = await call('create', 'create_agent', {
		name,
		persona: 'A test agent created by the three.ws Zapier app review run.',
		systemPrompt: 'Answer in one short sentence.',
		temperature: '0.3',
		skills: ['greet', 'remember'],
	});
	const agentId = steps.createAgent.id;
	steps.findAgentByName = await call('search', 'find_agent', { query: name.toUpperCase() });
	steps.findAgentById = await call('search', 'find_agent', { query: agentId });
	steps.updateAgent = await call('create', 'update_agent', { agentId, name: `${name} (renamed)` });
	steps.newAgent = await call('trigger', 'new_agent', {});
	steps.sendMessage = await call('create', 'send_message', { agentId, message: 'Say hello in five words.' });
	steps.newAgentMessage = await call('trigger', 'new_agent_message', { agentId, role: 'assistant' });
	steps.newAgentMessageAny = await call('trigger', 'new_agent_message', { agentId, role: 'any' });
	steps.startRun = await call('create', 'start_run', { agentId, goal: 'Reply with the single word ready.', maxSteps: '2', waitForResult: true });
	for (let i = 0; i < MAX_RUN_POLLS; i++) {
		steps.agentRunFinished = await call('trigger', 'agent_run_finished', { agentId });
		if (steps.agentRunFinished.some((r) => r.id === steps.startRun.id)) break;
		await wait(5000);
	}

	// 3D generation and the library
	steps.generateModel = await call('create', 'generate_model', { prompt, tier: 'draft' });
	steps.findGeneration = [steps.generateModel];
	for (let i = 0; i < MAX_JOB_POLLS && steps.generateModel.jobId && steps.findGeneration[0].status !== 'done'; i++) {
		if (steps.findGeneration[0].status === 'failed') break;
		await wait(5000);
		steps.findGeneration = await call('search', 'find_generation', { jobId: steps.generateModel.jobId });
	}
	const glbUrl = steps.findGeneration[0].glbUrl;
	steps.newGeneration = await call('trigger', 'new_generation', {});
	steps.generationFailed = await call('trigger', 'generation_failed', { includeStalled: true });
	steps.saveModel = await call('create', 'save_model', {
		glbUrl,
		name: `Zapier review chair ${stamp}`,
		visibility: 'private',
		tags: 'zapier,review',
		prompt,
	});
	const modelId = steps.saveModel.id;
	steps.findModelById = await call('search', 'find_model', { query: modelId });
	steps.findModelByName = await call('search', 'find_model', { query: `Zapier review chair ${stamp}` });
	steps.updateModel = await call('create', 'update_model', { modelId, description: 'Saved by the three.ws Zapier app review run.', tags: ['zapier', 'review', 'chair'] });
	steps.listModels = await call('trigger', 'list_models', {});
	steps.newModel = await call('trigger', 'new_model', {});
	steps.newModelPrivate = await call('trigger', 'new_model', { visibility: 'private' });

	// Clean up the agent, then the error cases against the agent that is gone.
	steps.deleteAgent = await call('create', 'delete_agent', { agentId });
	steps.findDeletedAgent = await call('search', 'find_agent', { query: agentId });
	steps.findUnknownGeneration = await call('search', 'find_generation', { jobId: 'f1.not-a-job' });
	steps.errorCase = await expectReject(call('create', 'send_message', { agentId, message: 'Are you there?' }));
	steps.emptyUpdate = await expectReject(call('create', 'update_model', { modelId }));
	steps.badKey = await expectReject(call('auth', null, {}, { apiKey: 'sk_live_not_a_real_key' }));

	return { steps, agentId, modelId, prompt };
}

module.exports = { runScenario, promptFor };
