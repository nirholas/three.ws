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

// How long Start Agent Run follows a run, inside Zapier's 30 second step limit.
const FOLLOW_SECONDS = 20;

/** The latest run state in a run's event stream: its `done` event, else its last `status` event. */
const lastRunEvent = (text) => {
	let latest = null;
	for (const block of String(text || '').split(/\n\n+/)) {
		const lines = block.split('\n');
		const event = (lines.find((l) => l.startsWith('event: ')) || '').slice(7);
		const data = lines.filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
		if ((event === 'done' || event === 'status') && data) {
			try {
				latest = JSON.parse(data);
			} catch {
				// A cut-off final event: keep the previous state.
			}
		}
	}
	return latest;
};

const startRun = {
	key: 'start_run',
	noun: 'Run',
	display: {
		label: 'Start Agent Run',
		description: 'Gives an agent a goal to work on by itself with its tools. A short run returns its result in this step; pair a longer one with the Agent Run Finished trigger.',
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
			{
				key: 'waitForResult',
				label: 'Wait for Result',
				type: 'boolean',
				default: 'true',
				helpText: `Yes: follow the run for up to ${FOLLOW_SECONDS} seconds and return its result when it finishes in that time. No: return as soon as the run is queued.`,
			},
		],
		perform: async (z, bundle) => {
			const { agentId, goal, maxSteps, budgetCreditsUsd, model, waitForResult } = bundle.inputData;
			// Credits only: an on-chain budget (budgetUsd) is never sent from Zapier.
			const body = compact({
				goal,
				maxSteps: maxSteps === undefined || maxSteps === '' ? undefined : Number(maxSteps),
				budgetCreditsUsd: budgetCreditsUsd === undefined || budgetCreditsUsd === '' ? undefined : Number(budgetCreditsUsd),
				model,
			});
			const run = json(await z.request({ url: agentUrl(agentId, '/runs'), method: 'POST', body })).data;
			if (waitForResult === false || waitForResult === 'false' || run.status !== 'queued') return run;
			// The run's event stream steps the run while it is open
			// (GET /api/v1/runs/:id/events), so a short run finishes here without
			// waiting for the server's background driver. It closes on its own
			// when the run ends or after FOLLOW_SECONDS.
			const stream = await z.request({
				url: `${ORIGIN}/api/v1/runs/${encodeURIComponent(run.id)}/events`,
				params: { maxSeconds: FOLLOW_SECONDS },
				headers: { accept: 'text/event-stream' },
			});
			return lastRunEvent(stream.content) || run;
		},
		outputFields: [
			{ key: 'id', label: 'Run ID' },
			{ key: 'agentId', label: 'Agent ID' },
			{ key: 'goal', label: 'Goal' },
			{ key: 'status', label: 'Status' },
			{ key: 'result', label: 'Result' },
			{ key: 'error', label: 'Error' },
			{ key: 'summary', label: 'Summary' },
			{ key: 'model', label: 'Model' },
			{ key: 'maxSteps', label: 'Max Steps', type: 'integer' },
			{ key: 'stepCount', label: 'Steps', type: 'integer' },
			{ key: 'spent__creditsUsd', label: 'Credits Spent (USD)', type: 'number' },
			{ key: 'createdAt', label: 'Created At', type: 'datetime' },
			{ key: 'finishedAt', label: 'Finished At', type: 'datetime' },
		],
		sample: samples.run,
	},
};

module.exports = { createAgent, updateAgent, deleteAgent, sendMessage, startRun, lastRunEvent };
