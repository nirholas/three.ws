'use strict';

const { ORIGIN, json } = require('../lib/api');
const { agentOutputFields } = require('../lib/fields');
const samples = require('../lib/samples');

const perform = async (z) => {
	const response = await z.request({ url: `${ORIGIN}/api/v1/agents`, params: { limit: 100 } });
	return json(response).data || [];
};

module.exports = {
	key: 'new_agent',
	noun: 'Agent',
	display: {
		label: 'New Agent',
		description: 'Triggers when an agent is created on your account.',
	},
	operation: { perform, outputFields: agentOutputFields, sample: samples.agent },
};
