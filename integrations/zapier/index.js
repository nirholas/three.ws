'use strict';

// three.ws for Zapier. Every trigger polls a real list endpoint (so it works on
// every three.ws plan, with no webhook slots used), every action and search
// calls the same public API the rest of the platform documents
// (https://three.ws/docs/api-reference), and the API key is attached only to
// requests for https://three.ws.

const { version: platformVersion } = require('zapier-platform-core');
const { version } = require('./package.json');
const authentication = require('./authentication');
const { addAuth, handleErrors } = require('./lib/api');

const newGeneration = require('./triggers/new_generation');
const generationFailed = require('./triggers/generation_failed');
const newModel = require('./triggers/new_model');
const newAgent = require('./triggers/new_agent');
const newAgentMessage = require('./triggers/new_agent_message');
const agentRunFinished = require('./triggers/agent_run_finished');
const dropdowns = require('./triggers/dropdowns');

const generateModel = require('./creates/generate_model');
const saveModel = require('./creates/save_model');
const updateModel = require('./creates/update_model');
const agents = require('./creates/agents');

const findGeneration = require('./searches/find_generation');
const findModel = require('./searches/find_model');
const findAgent = require('./searches/find_agent');

const byKey = (list) => Object.fromEntries(list.map((item) => [item.key, item]));

module.exports = {
	version,
	platformVersion,
	authentication,
	beforeRequest: [addAuth],
	afterResponse: [handleErrors],
	triggers: byKey([
		newGeneration,
		generationFailed,
		newModel,
		newAgent,
		newAgentMessage,
		agentRunFinished,
		dropdowns.listAgents,
		dropdowns.listModels,
		dropdowns.listChatModels,
		dropdowns.listStrategies,
	]),
	creates: byKey([
		generateModel,
		saveModel,
		updateModel,
		agents.createAgent,
		agents.updateAgent,
		agents.deleteAgent,
		agents.sendMessage,
		agents.startRun,
	]),
	searches: byKey([findGeneration, findModel, findAgent]),
	searchOrCreates: {
		find_agent: {
			key: 'find_agent',
			display: { label: 'Find or Create Agent', description: 'Finds an agent by name, or creates it when there is none.' },
			search: 'find_agent',
			create: 'create_agent',
		},
	},
};
