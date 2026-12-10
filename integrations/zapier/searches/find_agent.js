'use strict';

const { ORIGIN, json, allAgents } = require('../lib/api');
const { agentOutputFields } = require('../lib/fields');
const samples = require('../lib/samples');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const perform = async (z, bundle) => {
	const query = String(bundle.inputData.query || '').trim();
	if (UUID.test(query)) {
		try {
			return [json(await z.request({ url: `${ORIGIN}/api/v1/agents/${query}` })).data];
		} catch (err) {
			if (err && err.status === 404) return [];
			throw err;
		}
	}
	const wanted = query.toLowerCase();
	return (await allAgents(z)).filter((a) => String(a.name || '').trim().toLowerCase() === wanted);
};

module.exports = {
	key: 'find_agent',
	noun: 'Agent',
	display: {
		label: 'Find Agent',
		description: 'Finds one of your agents by its exact name or its ID.',
	},
	operation: {
		inputFields: [
			{
				key: 'query',
				label: 'Name or ID',
				required: true,
				helpText: 'The agent\'s exact name (case does not matter) or its agent ID.',
			},
		],
		perform,
		outputFields: agentOutputFields,
		sample: samples.agent,
	},
};
