'use strict';

// Create, update and delete an agent, send it a message, and start a run.

const { ORIGIN, json, compact, list } = require('../lib/api');
const { agentOutputFields, agentIdField, agentSettingsFields } = require('../lib/fields');
const samples = require('../lib/samples');

const agentUrl = (id, rest = '') => `${ORIGIN}/api/v1/agents/${encodeURIComponent(id)}${rest}`;

const settings = (input) =>
	compact({
		name: input.name,
		persona: input.persona,
		systemPrompt: input.systemPrompt,
		model: input.model,
		temperature: input.temperature === undefined || input.temperature === '' ? undefined : Number(input.temperature),
		skills: list(input.skills),
		strategy: input.strategy,
	});

const createAgent = {
	key: 'create_agent',
	noun: 'Agent',
	display: {
		label: 'Create Agent',
		description: 'Creates an AI agent with its own public page and custodial wallets.',
	},
	operation: {
		inputFields: agentSettingsFields(true),
		perform: async (z, bundle) => json(await z.request({ url: `${ORIGIN}/api/v1/agents`, method: 'POST', body: settings(bundle.inputData) })).data.agent,
		outputFields: agentOutputFields,
		sample: samples.agent,
	},
};

const updateAgent = {
	key: 'update_agent',
	noun: 'Agent',
	display: {
		label: 'Update Agent',
		description: 'Changes an agent\'s name, persona, system prompt, model, skills or strategy. Fields you leave empty keep their value.',
	},
	operation: {
		inputFields: [agentIdField(), ...agentSettingsFields(false)],
		perform: async (z, bundle) => {
			const patch = settings(bundle.inputData);
			if (Object.keys(patch).length === 0) {
				throw new z.errors.Error('Fill in at least one setting to change.', 'nothing_to_update', 400);
			}
			return json(await z.request({ url: agentUrl(bundle.inputData.agentId), method: 'PATCH', body: patch })).data;
		},
		outputFields: agentOutputFields,
		sample: samples.agent,
	},
};

const deleteAgent = {
	key: 'delete_agent',
	noun: 'Agent',
	display: {
		label: 'Delete Agent',
		description: 'Deletes an agent. Its automations stop and its open runs are cancelled.',
	},
	operation: {
		inputFields: [agentIdField()],
		perform: async (z, bundle) => json(await z.request({ url: agentUrl(bundle.inputData.agentId), method: 'DELETE' })).data,
		outputFields: [
			{ key: 'id', label: 'Agent ID' },
			{ key: 'deleted', label: 'Deleted', type: 'boolean' },
		],
		sample: samples.deletedAgent,
	},
};

const sendMessage = {
	key: 'send_message',
	noun: 'Message',
	display: {
		label: 'Send Message to Agent',
		description: 'Sends a message to one of your agents and returns its reply.',
	},
	operation: {
		inputFields: [
			agentIdField(),
			{ key: 'message', label: 'Message', required: true, type: 'text', helpText: 'What to say to the agent.' },
			{
				key: 'model',
				label: 'Model',
				dynamic: 'list_chat_models.id.label',
				helpText: 'Optional. Answers this one message with a different model than the agent default.',
			},
		],
		perform: async (z, bundle) => {
			const { agentId, message, model } = bundle.inputData;
			const reply = json(await z.request({ url: agentUrl(agentId, '/messages'), method: 'POST', body: compact({ message, model, channel: 'api' }) })).data;
			return { ...reply, agentId };
		},
		outputFields: [
			{ key: 'id', label: 'Message ID', type: 'integer' },
			{ key: 'agentId', label: 'Agent ID' },
			{ key: 'content', label: 'Reply' },
			{ key: 'model', label: 'Model' },
			{ key: 'provider', label: 'Provider' },
			{ key: 'usage__inputTokens', label: 'Input Tokens', type: 'integer' },
			{ key: 'usage__outputTokens', label: 'Output Tokens', type: 'integer' },
			{ key: 'costCredits', label: 'Cost (Credits)', type: 'number' },
			{ key: 'freeTier', label: 'Free Tier', type: 'boolean' },
			{ key: 'createdAt', label: 'Created At', type: 'datetime' },
		],
		sample: samples.reply,
	},
};

const startRun = {
	key: 'start_run',
	noun: 'Run',
	display: {
		label: 'Start Agent Run',
		description: 'Gives an agent a goal to work on by itself with its tools. Pair it with the Agent Run Finished trigger to act on the result.',
	},
	operation: {
		inputFields: [
			agentIdField(),
			{ key: 'goal', label: 'Goal', required: true, type: 'text', helpText: 'What the agent should get done, up to 8000 characters.' },
			{ key: 'maxSteps', label: 'Max Steps', type: 'integer', default: '12', helpText: 'The most tool-using steps the run may take, from 1 to 60.' },
			{
				key: 'budgetCreditsUsd',
				label: 'Credit Budget (USD)',
				type: 'number',
				helpText: 'The most account credits the run may use, in USD. Leave empty or 0 to stay on the free tier.',
			},
			{
				key: 'model',
				label: 'Model',
				dynamic: 'list_chat_models.id.label',
				helpText: 'Optional. Runs with this model instead of the agent default.',
			},
		],
		perform: async (z, bundle) => {
			const { agentId, goal, maxSteps, budgetCreditsUsd, model } = bundle.inputData;
			// Credits only: an on-chain budget (budgetUsd) is never sent from Zapier.
			const body = compact({
				goal,
				maxSteps: maxSteps === undefined || maxSteps === '' ? undefined : Number(maxSteps),
				budgetCreditsUsd: budgetCreditsUsd === undefined || budgetCreditsUsd === '' ? undefined : Number(budgetCreditsUsd),
				model,
			});
			return json(await z.request({ url: agentUrl(agentId, '/runs'), method: 'POST', body })).data;
		},
		outputFields: [
			{ key: 'id', label: 'Run ID' },
			{ key: 'agentId', label: 'Agent ID' },
			{ key: 'goal', label: 'Goal' },
			{ key: 'status', label: 'Status' },
			{ key: 'maxSteps', label: 'Max Steps', type: 'integer' },
			{ key: 'createdAt', label: 'Created At', type: 'datetime' },
		],
		sample: samples.run,
	},
};

module.exports = { createAgent, updateAgent, deleteAgent, sendMessage, startRun };
