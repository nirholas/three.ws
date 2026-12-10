'use strict';

// Polls one agent's thread with you, newest first. Message IDs only grow, so
// each message triggers once.

const { ORIGIN, json } = require('../lib/api');
const { agentIdField } = require('../lib/fields');

const perform = async (z, bundle) => {
	const { agentId, role } = bundle.inputData;
	const response = await z.request({ url: `${ORIGIN}/api/v1/agents/${encodeURIComponent(agentId)}/messages`, params: { limit: 100 } });
	const messages = json(response).data || [];
	return messages.filter((m) => !role || role === 'any' || m.role === role).map((m) => ({ ...m, agentId }));
};

module.exports = {
	key: 'new_agent_message',
	noun: 'Message',
	display: {
		label: 'New Agent Message',
		description: 'Triggers when a new message is added to your conversation with an agent.',
	},
	operation: {
		inputFields: [
			agentIdField({ altersDynamicFields: false }),
			{
				key: 'role',
				label: 'From',
				required: true,
				default: 'assistant',
				choices: { assistant: 'Agent replies', user: 'Messages to the agent', any: 'Both' },
				helpText: 'Agent replies triggers on what the agent says. Messages to the agent triggers on what was sent to it, from any channel.',
			},
		],
		perform,
		outputFields: [
			{ key: 'id', label: 'Message ID', type: 'integer' },
			{ key: 'agentId', label: 'Agent ID' },
			{ key: 'role', label: 'Role' },
			{ key: 'content', label: 'Content' },
			{ key: 'channel', label: 'Channel' },
			{ key: 'model', label: 'Model' },
			{ key: 'createdAt', label: 'Created At', type: 'datetime' },
		],
		sample: {
			id: 48213,
			agentId: '3f3d27b8-096e-4456-b2a0-55fc03f3258e',
			role: 'assistant',
			content: 'Hi! I am your three.ws agent. Ask me about your 3D models or anything else.',
			channel: 'api',
			model: 'llama-3.3-70b',
			toolCalls: [],
			signatures: [],
			createdAt: '2026-12-10T06:52:10.000Z',
		},
	},
};
