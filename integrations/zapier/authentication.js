'use strict';

// API key authentication. The test call is GET /api/v1/me, which answers for
// any valid key and names the account and the key's scopes.

const { ORIGIN, json } = require('./lib/api');

const test = async (z) => {
	const response = await z.request({ url: `${ORIGIN}/api/v1/me` });
	const me = json(response).data || {};
	const scopes = (me.auth && me.auth.scopes) || [];
	return {
		userId: me.userId,
		apiKeyId: (me.auth && me.auth.apiKeyId) || null,
		scopes: scopes.join(' '),
		canWriteAgents: scopes.includes('agents:write'),
		canGenerate: scopes.includes('generate'),
	};
};

module.exports = {
	type: 'custom',
	fields: [
		{
			key: 'apiKey',
			label: 'API Key',
			required: true,
			type: 'password',
			helpText:
				'Create a key with the **Connector** preset at [three.ws/dashboard/api-keys](https://three.ws/dashboard/api-keys) and paste the full key (it starts with `sk_live_`). A Connector key can read and write your agents and 3D models and can never spend funds.',
		},
	],
	test,
	// Shown in the Zapier account list, so two three.ws accounts stay apart.
	connectionLabel: (z, bundle) => `three.ws account ${String(bundle.inputData.userId || '').slice(0, 8)}`,
};
