'use strict';

// What a correct run of test/scenario.js returns, checked the same way live
// and in replay.

const assert = require('node:assert/strict');

const errorJson = (err) => {
	try {
		return JSON.parse(err.message);
	} catch {
		return { message: err.message };
	}
};

function assertScenario({ steps, agentId, modelId, prompt }) {
	assert.match(steps.auth.userId, /^[0-9a-f-]{36}$/);
	assert.equal(steps.auth.canWriteAgents, true, 'the key needs agents:write (use the Connector preset)');
	assert.equal(steps.auth.canGenerate, true, 'the key needs generate (use the Connector preset)');
	assert.match(steps.auth.label, /^three\.ws account [0-9a-f]{8}$/);
	assert.ok(steps.listChatModels.length > 0, 'at least one tool-capable model is available');
	assert.ok(steps.listChatModels.every((m) => m.id && m.label));
	assert.ok(steps.listStrategies.length > 0);

	assert.match(agentId, /^[0-9a-f-]{36}$/);
	assert.deepEqual(steps.createAgent.skills, ['greet', 'remember']);
	assert.equal(steps.createAgent.temperature, 0.3);
	assert.deepEqual(steps.findAgentByName.map((a) => a.id), [agentId], 'name search ignores case');
	assert.deepEqual(steps.findAgentById.map((a) => a.id), [agentId]);
	assert.match(steps.updateAgent.name, /\(renamed\)$/);
	assert.equal(steps.updateAgent.persona, steps.createAgent.persona, 'fields left empty keep their value');
	assert.ok(steps.newAgent.some((a) => a.id === agentId), 'New Agent sees the new agent');
	assert.match(steps.sendMessage.content, /\S/);
	assert.equal(steps.sendMessage.agentId, agentId);
	assert.ok(steps.newAgentMessage.length > 0 && steps.newAgentMessage.every((m) => m.role === 'assistant'));
	assert.ok(steps.newAgentMessage.some((m) => m.id === steps.sendMessage.id), 'the reply triggers New Agent Message');
	assert.ok(steps.newAgentMessageAny.some((m) => m.role === 'user'), 'Both includes the message sent to the agent');
	assert.equal(new Set(steps.newAgentMessageAny.map((m) => m.id)).size, steps.newAgentMessageAny.length, 'message IDs are unique');
	assert.equal(steps.startRun.agentId, agentId);
	assert.ok(['completed', 'failed', 'budget_exhausted'].includes(steps.startRun.status), `Start Agent Run follows a short run to its end (got ${steps.startRun.status})`);
	const finished = steps.agentRunFinished.find((r) => r.id === steps.startRun.id);
	assert.ok(finished, 'the run shows up in Agent Run Finished once it ends');
	assert.ok(['completed', 'failed', 'cancelled', 'budget_exhausted'].includes(finished.status));

	assert.match(steps.generateModel.jobId, /\S/, 'a fresh prompt gets a real job (a cache hit has none)');
	assert.equal(steps.generateModel.prompt, prompt);
	assert.ok(['queued', 'running', 'done'].includes(steps.generateModel.status), `unexpected status ${steps.generateModel.status}`);
	const done = steps.findGeneration[0];
	assert.equal(done.status, 'done', `generation ended ${done.status}: ${done.error || ''}`);
	assert.equal(done.jobId, steps.generateModel.jobId);
	assert.match(done.glbUrl, /^https:\/\/.+\.glb/);
	assert.match(done.viewerUrl, /^https:\/\/three\.ws\/viewer\?src=/);
	assert.ok(steps.newGeneration.some((g) => g.glbUrl === done.glbUrl), 'New 3D Model Generated sees the finished job');
	assert.ok(steps.generationFailed.every((g) => g.status === 'failed' || g.stalled));

	assert.match(modelId, /^[0-9a-f-]{36}$/);
	assert.equal(steps.saveModel.visibility, 'private');
	assert.match(steps.saveModel.viewUrl, /^https:\/\//);
	assert.deepEqual(steps.findModelById.map((m) => m.id), [modelId]);
	assert.deepEqual(steps.findModelByName.map((m) => m.id), [modelId]);
	assert.deepEqual(steps.updateModel.tags, ['zapier', 'review', 'chair']);
	assert.equal(steps.updateModel.name, steps.saveModel.name, 'fields left empty keep their value');
	assert.ok(steps.listModels.some((m) => m.id === modelId));
	assert.ok(steps.newModel.some((m) => m.id === modelId));
	assert.ok(steps.newModelPrivate.every((m) => m.visibility === 'private'));

	assert.deepEqual(steps.deleteAgent, { id: agentId, deleted: true });
	assert.deepEqual(steps.findDeletedAgent, [], 'a search for a missing agent finds nothing instead of failing');
	assert.deepEqual(steps.findUnknownGeneration, []);
	assert.deepEqual(errorJson(steps.errorCase), { message: 'No agent with that id. (HTTP 404)', code: 'not_found', status: 404 });
	assert.equal(errorJson(steps.emptyUpdate).code, 'nothing_to_update');
	assert.equal(steps.badKey.name, 'ExpiredAuthError');
	assert.match(steps.badKey.message, /Reconnect three\.ws/);
}

module.exports = { assertScenario };
