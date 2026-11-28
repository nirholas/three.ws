// agent.created / agent.updated / agent.deleted developer-webhook events.
//
// GET /api/v1/webhooks/events advertises these three and endpoints subscribe to
// them, so every surface that creates, edits or deletes an agent raises one:
// createAgentIdentity (every creation path), the v1 agents API, and the Studio's
// /api/agents update and delete. They are account-level events (agentScoped
// false in the events listing), so they go to endpoints that are not narrowed to
// a single agent, the same as the avatar.* events.

import { dispatchWebhooks } from './webhook-dispatch.js';
import { env } from './env.js';

/**
 * The public-safe `data` of an agent event: identity fields only, never the
 * system prompt, wallet keys or meta.
 * @param {object} row an agent_identities row (may be a partial projection)
 */
export function agentEventData(row) {
	return {
		id: row.id,
		name: row.name ?? null,
		persona: row.description ?? null,
		isPublic: row.is_public !== false,
		avatarId: row.avatar_id ?? null,
		url: `${env.APP_ORIGIN}/agents/${row.id}`,
		createdAt: row.created_at ?? null,
		updatedAt: row.updated_at ?? null,
	};
}

/**
 * Queue an agent event for the owner's webhooks. Never throws and never delays
 * the caller beyond the queue insert: a webhook problem must not fail the write
 * that already happened.
 * @param {'agent.created'|'agent.updated'|'agent.deleted'} type
 * @param {object} row the agent row after the change
 * @param {{ userId?: string }} [opts] owner id when the row projection lacks user_id
 */
export async function raiseAgentEvent(type, row, { userId } = {}) {
	if (!row?.id) return;
	const owner = userId || row.user_id;
	if (!owner) return;
	const data = type === 'agent.deleted' ? { ...agentEventData(row), deleted: true } : agentEventData(row);
	try {
		await dispatchWebhooks({ userId: owner, eventType: type, data });
	} catch (err) {
		console.warn(`[agent-webhook-events] ${type} dispatch failed for ${row.id}: ${err?.message || err}`);
	}
}
