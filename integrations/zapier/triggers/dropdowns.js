'use strict';

// Hidden triggers that feed the dynamic dropdowns (agent, 3D model, language
// model, strategy). Agents and models page with Zapier's cursor store, so an
// account with more than one page still sees every entry.

const { ORIGIN, json, compact } = require('../lib/api');

const hidden = (key, noun, perform, sample, extra = {}) => ({
	key,
	noun,
	display: { label: `List ${noun}s`, description: `Lists your ${noun.toLowerCase()}s for a dropdown.`, hidden: true },
	operation: { perform, sample, ...extra },
});

// Zapier's cursor store (strings only) carries the API cursor from one page to
// the next. Page one never reads it and writes it only when there is a page
// two. A later page with no stored cursor, or with END (written after the last
// page), returns nothing instead of page one again.
const END = 'end';

const pageCursor = async (z, bundle) => {
	if (!(bundle.meta && bundle.meta.page)) return { first: true, cursor: null };
	const cursor = await z.cursor.get();
	return { first: false, cursor: cursor && cursor !== END ? cursor : null };
};

const saveCursor = async (z, page, next) => {
	if (next) await z.cursor.set(String(next));
	else if (!page.first) await z.cursor.set(END);
};

const listAgents = async (z, bundle) => {
	const page = await pageCursor(z, bundle);
	if (!page.first && !page.cursor) return [];
	const response = await z.request({ url: `${ORIGIN}/api/v1/agents`, params: compact({ limit: 100, cursor: page.cursor }) });
	const body = json(response);
	await saveCursor(z, page, body.meta && body.meta.hasMore ? body.meta.nextCursor : null);
	return (body.data || []).map((a) => ({ id: a.id, name: a.name || a.id }));
};

const listModels = async (z, bundle) => {
	const page = await pageCursor(z, bundle);
	if (!page.first && !page.cursor) return [];
	const response = await z.request({ url: `${ORIGIN}/api/avatars`, params: compact({ limit: 100, cursor: page.cursor }) });
	const body = json(response);
	await saveCursor(z, page, body.next_cursor);
	return (body.avatars || []).map((m) => ({ id: m.id, name: m.name || m.slug || m.id }));
};

// Only models that can drive an agent (tool calling) and are up right now.
const listChatModels = async (z) => {
	const response = await z.request({ url: `${ORIGIN}/api/v1/models` });
	return (json(response).agent_models || [])
		.filter((m) => m.tools && m.available)
		.map((m) => ({ id: m.id, label: `${m.label} (${m.family})${m.free ? ', free' : ''}` }));
};

const listStrategies = async (z) => {
	const response = await z.request({ url: `${ORIGIN}/api/v1/strategies` });
	return (json(response).data || []).map((s) => ({ id: s.id, name: s.name, summary: s.summary }));
};

module.exports = {
	listAgents: hidden('list_agents', 'Agent', listAgents, { id: '3f3d27b8-096e-4456-b2a0-55fc03f3258e', name: 'My First Agent' }, { canPaginate: true }),
	listModels: hidden('list_models', '3D Model', listModels, { id: 'b2a7f1d0-5c4e-4b8a-9f3d-1e2c3d4e5f60', name: 'Wooden chair' }, { canPaginate: true }),
	listChatModels: hidden('list_chat_models', 'Language Model', listChatModels, { id: 'claude-sonnet-5', label: 'Claude Sonnet 5 (Anthropic)' }),
	listStrategies: hidden('list_strategies', 'Strategy', listStrategies, { id: 'momentum', name: 'Momentum', summary: 'Watches Solana tokens with accelerating price and volume.' }),
};
