'use strict';

// Polls one agent's runs and returns only those in a terminal status, so a run
// triggers once, when it ends, never while it is still running.

const { ORIGIN, TERMINAL_RUN, json } = require('../lib/api');
const { agentIdField } = require('../lib/fields');
const samples = require('../lib/samples');

const perform = async (z, bundle) => {
	const { agentId, status } = bundle.inputData;
	const response = await z.request({ url: `${ORIGIN}/api/v1/agents/${encodeURIComponent(agentId)}/runs`, params: { limit: 100 } });
	const runs = json(response).data || [];
	return runs.filter((r) => TERMINAL_RUN.includes(r.status) && (!status || r.status === status));
};

module.exports = {
	key: 'agent_run_finished',
	noun: 'Run',
	display: {
		label: 'Agent Run Finished',
		description: 'Triggers when one of an agent\'s runs completes, fails, is cancelled or runs out of budget.',
	},
	operation: {
		inputFields: [
			agentIdField(),
			{
				key: 'status',
				label: 'Status',
				choices: { completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled', budget_exhausted: 'Budget exhausted' },
				helpText: 'Only trigger for runs that ended this way. Leave empty for every finished run.',
			},
		],
		perform,
		outputFields: [
			{ key: 'id', label: 'Run ID' },
			{ key: 'agentId', label: 'Agent ID' },
			{ key: 'goal', label: 'Goal' },
			{ key: 'status', label: 'Status' },
			{ key: 'summary', label: 'Summary' },
			{ key: 'result', label: 'Result' },
			{ key: 'error', label: 'Error' },
			{ key: 'model', label: 'Model' },
			{ key: 'stepCount', label: 'Steps', type: 'integer' },
			{ key: 'spent__creditsUsd', label: 'Credits Spent (USD)', type: 'number' },
			{ key: 'source', label: 'Source' },
			{ key: 'automationId', label: 'Automation ID' },
			{ key: 'startedAt', label: 'Started At', type: 'datetime' },
			{ key: 'finishedAt', label: 'Finished At', type: 'datetime' },
		],
		sample: samples.runFinished,
	},
};
