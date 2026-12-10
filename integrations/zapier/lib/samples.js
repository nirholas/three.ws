'use strict';
const { agentSample } = require('./fields');
module.exports = { agent: agentSample, deletedAgent: { id: agentSample.id, deleted: true }, model: {}, savedModel: {}, generation: {}, reply: {}, run: {} };
