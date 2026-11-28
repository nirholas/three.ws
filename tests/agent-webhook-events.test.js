/**
 * agent.created / agent.updated / agent.deleted developer-webhook events.
 *
 * GET /api/v1/webhooks/events advertises all three and POST /api/v1/webhooks
 * accepts them as subscriptions, so an endpoint (a Make or n8n trigger, a
 * customer's server) can subscribe to them. They must actually fire: once when
 * an agent is created on any surface (every surface creates through
 * createAgentIdentity), once per v1 update, and once per v1 delete.
 *
 * Only the db / wallet / discovery boundaries are stubbed; dispatchWebhooks is
 * replaced by a spy so the test asserts the exact event each call raises.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const dispatched = [];
vi.mock('../api/_lib/webhook-dispatch.js', () => ({
	dispatchWebhooks: vi.fn(async (event) => {
		dispatched.push(event);
		return [];
	}),
}));

const agentRow = {
	id: '0b6f2a52-2b44-4c1c-9f2e-4d6c1a7e9b10',
	user_id: 'user-7',
	name: 'Scout',
	description: 'Finds models.',
	persona_prompt: null,
	skills: ['greet'],
	meta: {},
	status: 'running',
	is_public: true,
	avatar_id: null,
	created_at: '2026-11-28T08:00:00.000Z',
	updated_at: '2026-11-28T08:00:00.000Z',
};

const sqlMock = vi.hoisted(() => {
	const fn = vi.fn(async () => []);
	fn.transaction = vi.fn(async () => []);
	return fn;
});
vi.mock('../api/_lib/db.js', () => ({ sql: sqlMock }));
vi.mock('../api/_lib/agent-wallet.js', () => ({
	generateAgentWallet: vi.fn(async () => ({ address: '0xabc', encrypted_key: 'enc' })),
	generateSolanaAgentWallet: vi.fn(async () => ({ address: 'So1ana', encrypted_secret: 'enc' })),
}));
vi.mock('../api/_lib/agent-token-plan.js', () => ({ ensureAgentLaunchPath: vi.fn(async () => {}) }));
vi.mock('../api/_lib/identity-integrity.js', () => ({
	checkIdentityIntegrity: vi.fn(async () => ({ status: 'ok', configured: false, similar: [], reasons: [] })),
}));
vi.mock('../api/_lib/indexnow-queue.js', () => ({ announceIndexNow: vi.fn() }));
vi.mock('../api/_lib/feed.js', () => ({ publishFeedEvent: vi.fn(async () => {}) }));
vi.mock('../api/_lib/inference-billing.js', () => ({
	normalizeInferenceBudget: (b) => b,
	getInferenceBudget: () => null,
	resumeAfterBudgetChange: vi.fn(async () => false),
	InferenceBillingError: class extends Error {},
}));

const { createAgentIdentity } = await import('../api/_lib/agent-create.js');
const { updateAgent, deleteAgent } = await import('../api/_lib/agents-v1/agents.js');

beforeEach(() => {
	dispatched.length = 0;
	sqlMock.mockImplementation(async (strings) => {
		const text = strings.join(' ');
		if (/INSERT INTO agent_identities/i.test(text)) return [{ ...agentRow }];
		if (/UPDATE agent_identities SET/i.test(text)) {
			return [{ ...agentRow, name: 'Scout II', updated_at: '2026-11-28T08:05:00.000Z' }];
		}
		return [];
	});
});

describe('agent webhook events', () => {
	it('raises agent.created once when an agent is created', async () => {
		const { agent } = await createAgentIdentity({ userId: 'user-7', name: 'Scout', description: 'Finds models.' });
		expect(agent.id).toBe(agentRow.id);
		const events = dispatched.filter((e) => e.eventType === 'agent.created');
		expect(events).toHaveLength(1);
		expect(events[0].userId).toBe('user-7');
		expect(events[0].data).toMatchObject({ id: agentRow.id, name: 'Scout', persona: 'Finds models.', isPublic: true });
		expect(events[0].data.url).toMatch(new RegExp(`/agents/${agentRow.id}$`));
	});

	it('raises agent.updated with the new values after a v1 update', async () => {
		await updateAgent({ ...agentRow }, { name: 'Scout II' });
		const events = dispatched.filter((e) => e.eventType === 'agent.updated');
		expect(events).toHaveLength(1);
		expect(events[0].userId).toBe('user-7');
		expect(events[0].data).toMatchObject({ id: agentRow.id, name: 'Scout II', updatedAt: '2026-11-28T08:05:00.000Z' });
	});

	it('raises agent.deleted after a v1 delete', async () => {
		const result = await deleteAgent({ ...agentRow });
		expect(result).toEqual({ id: agentRow.id, deleted: true });
		const events = dispatched.filter((e) => e.eventType === 'agent.deleted');
		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({ userId: 'user-7', data: { id: agentRow.id, deleted: true } });
	});
});
