// Who pays for a model call: the rules, the prices, and the money actually moved,
// against the production schema in an in-process Postgres.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const db = vi.hoisted(() => ({ sql: null }));
vi.mock('../api/_lib/db.js', async (importOriginal) => {
	const sql = (...args) => db.sql(...args);
	sql.transaction = (queries) => db.sql.transaction(queries);
	return { ...(await importOriginal()), sql };
});
const notices = vi.hoisted(() => []);
vi.mock('../api/_lib/notify.js', () => ({ insertNotification: async (userId, type, payload) => notices.push({ userId, type, payload }) }));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: () => {} }));

const { parseAiCharges, resolveAiCharge } = await import('../api/_lib/pricing/ai-charges.js');
const { openAiCharge, openAgentCharge, priceAiCall, sellPrice } = await import('../api/_lib/ai-billing.js');
const { creditAccount, getCreditAccount, debitCredits } = await import('../api/_lib/credits.js');
const { admitCall, chargeCall } = await import('../api/_lib/agents-v1/billing.js');

const CLAUDE = { provider: 'anthropic', model: 'claude-opus-5' }; // $5 in, $25 out per million
const FREE = { provider: 'groq', model: 'qwen/qwen3.8-27b' };
const TOKENS = { input: 1_000, output: 1_000 }; // $0.03 of Claude

let pg;
let userId;
const fund = (amountUsd, id = userId) => creditAccount({ userId: id, amountUsd, idempotencyKey: randomUUID() });
const balance = async () => (await getCreditAccount(userId)).balanceUsd;
const newUser = async () => (await db.sql`insert into users (email) values (${`${randomUUID()}@example.test`}) returning id`)[0].id;

beforeAll(async () => {
	({ pg } = await createFullSchemaDb());
	db.sql = createPgliteSql({ pg }).sql;
}, 300_000);
afterAll(() => pg.close());
beforeEach(async () => {
	vi.unstubAllEnvs();
	notices.length = 0;
	userId = await newUser();
});

describe('rules', () => {
	it('charges for models that cost us money and leaves free ones free', () => {
		expect(resolveAiCharge(CLAUDE)).toMatchObject({ mode: 'paid', key: '*', markup: 1.2 });
		expect(resolveAiCharge(FREE)).toMatchObject({ mode: 'allowance', key: 'free-models' });
		expect(resolveAiCharge({ ...CLAUDE, ownKey: true })).toMatchObject({ mode: 'free', key: 'own-key' });
	});

	it('picks the most specific rule, and knows a vendor by every name it goes by', () => {
		const { charges, invalid } = parseAiCharges('*=off; xai/*=paid@1.5; anthropic/claude-opus*=paid@2; anthropic/claude-opus-5=free; openrouter/*=paid#0.01');
		expect(invalid).toEqual([]);
		expect(resolveAiCharge({ provider: 'grok', model: 'grok-4.7', charges }).key).toBe('xai/*');
		expect(resolveAiCharge({ ...CLAUDE, charges }).key).toBe('anthropic/claude-opus-5');
		expect(resolveAiCharge({ provider: 'vertex-anthropic', model: 'claude-opus-4-8', charges }).key).toBe('anthropic/claude-opus*');
		expect(resolveAiCharge({ provider: 'openrouter', model: 'anthropic/claude-opus-5', charges }).key).toBe('anthropic/claude-opus-5');
		expect(resolveAiCharge({ provider: 'openai', model: 'gpt-5.5', charges }).mode).toBe('off');
	});

	it('ignores entries it cannot read and reports them', () => {
		expect(parseAiCharges('xai/*=maybe; grok=paid; ; groq/*=free')).toEqual({ charges: { 'groq/*': { mode: 'free' } }, invalid: ['xai/*=maybe', 'grok=paid'] });
	});

	it('never sells a catalogued model below what it costs', () => {
		const cost = (o) => (o.input * 5 + o.output * 25) / 1e6;
		expect(priceAiCall({ rule: resolveAiCharge(CLAUDE), ...CLAUDE, ...TOKENS })).toBeCloseTo(cost(TOKENS) * 1.2, 6);
		expect(sellPrice('anthropic', 'claude-opus-5')).toEqual([6, 30]);
	});

	it('sells a model with no known price at the agent rate instead of giving it away', () => {
		const call = { provider: 'openai', model: 'brand-new-model' };
		expect(priceAiCall({ rule: resolveAiCharge(call), ...call, ...TOKENS })).toBeCloseTo(0.0035, 6);
	});

	it('can charge a flat price for a model that is free to us', () => {
		vi.stubEnv('AI_CHARGES', 'free-models=paid#0.002');
		expect(priceAiCall({ rule: resolveAiCharge(FREE), ...FREE, ...TOKENS })).toBe(0.002);
	});
});

describe('charging a message', () => {
	it('takes the price of the real usage, once the model has answered', async () => {
		await fund(5);
		const charge = await openAiCharge({ userId, ...CLAUDE, inputTokens: 1_000 });
		expect(await balance()).toBe(5);
		expect(await charge.settle({ ...CLAUDE, ...TOKENS })).toMatchObject({ chargedUsd: 0.036 });
		await charge.close();
		expect(await balance()).toBeCloseTo(4.964, 6);
	});

	it('refuses a paid model without credits, says what it needs, and charges nothing', async () => {
		await expect(openAiCharge({ userId, ...CLAUDE, inputTokens: 1_000 })).rejects.toMatchObject({
			status: 402,
			code: 'insufficient_credits',
			detail: { balance_usd: 0, recover: { url: 'https://three.ws/credits?amount=5' } },
		});
		await expect(openAiCharge({ userId: null, ...CLAUDE })).rejects.toMatchObject({ status: 401 });
	});

	it('does not let one small balance start many calls, and frees the money when a call ends', async () => {
		await fund(0.1);
		const first = await openAiCharge({ userId, ...CLAUDE });
		await expect(openAiCharge({ userId, ...CLAUDE })).rejects.toMatchObject({ code: 'insufficient_credits' });
		await first.close();
		await (await openAiCharge({ userId, ...CLAUDE })).close();
		expect(await balance()).toBe(0.1);
	});

	it('charges nothing for a free lane that stepped in, and no more than the model picked', async () => {
		await fund(5);
		const luna = { provider: 'openai', model: 'gpt-5.6-luna' }; // $1 in, $6 out
		const charge = await openAiCharge({ userId, ...luna });
		expect((await charge.settle({ ...FREE, ...TOKENS })).chargedUsd).toBe(0);
		expect((await charge.settle({ ...CLAUDE, ...TOKENS })).chargedUsd).toBeCloseTo(0.0084, 6);
	});

	it('charges nothing for a free model or the caller\'s own key', async () => {
		for (const call of [FREE, { ...CLAUDE, ownKey: true }]) {
			const charge = await openAiCharge({ userId, ...call });
			expect(charge.billed).toBe(false);
			expect((await charge.settle({ ...CLAUDE, ...TOKENS })).chargedUsd).toBe(0);
		}
	});

	it('refuses a model that is switched off, for everyone but people on their own key', async () => {
		vi.stubEnv('AI_CHARGES', 'anthropic/*=off');
		await fund(5);
		await expect(openAiCharge({ userId, ...CLAUDE })).rejects.toMatchObject({ status: 403, code: 'model_off' });
		expect((await openAiCharge({ userId, ...CLAUDE, ownKey: true })).billed).toBe(false);
	});

	it('still checks the balance on a database without the holds table', async () => {
		await fund(1);
		const real = db.sql.transaction;
		db.sql.transaction = async () => { throw Object.assign(new Error('relation "credit_holds" does not exist'), { code: '42P01' }); };
		try {
			expect((await openAiCharge({ userId, ...CLAUDE })).billed).toBe(true);
			await expect(openAiCharge({ userId: await newUser(), ...CLAUDE })).rejects.toMatchObject({ code: 'insufficient_credits' });
		} finally {
			db.sql.transaction = real;
		}
	});

	it('tells the owner once when the balance runs low', async () => {
		await fund(1.5);
		await debitCredits({ userId, amountUsd: 0.6, idempotencyKey: randomUUID() });
		await debitCredits({ userId, amountUsd: 0.1, idempotencyKey: randomUUID() });
		await vi.waitFor(() => expect(notices.filter((n) => n.type === 'credits_low')).toHaveLength(1));
	});
});

describe("an agent's own model", () => {
	const agentOf = async (meta = {}) => {
		const [row] = await db.sql`insert into agent_identities (user_id, name, meta) values (${userId}, 'Scout', ${JSON.stringify(meta)}::jsonb) returning id, user_id, name, meta`;
		return row;
	};
	const budget = { inference_budget: { daily_usd: 1, monthly_usd: null } };

	it('is paid by the owner when the owner talks to it', async () => {
		await fund(5);
		const charge = await openAgentCharge({ agent: await agentOf(), callerId: userId, ...CLAUDE });
		await charge.settle({ ...CLAUDE, ...TOKENS });
		expect(await balance()).toBeCloseTo(4.964, 6);
	});

	it('never spends the owner\'s credits on a visitor until the owner sets a budget', async () => {
		await fund(5);
		const agent = await agentOf();
		expect(await openAgentCharge({ agent, callerId: null, ...CLAUDE })).toBeNull();
		expect(await openAgentCharge({ agent, callerId: null, ...CLAUDE })).toBeNull();
		expect(notices).toMatchObject([{ type: 'agent_model_unfunded', payload: { reason: 'no_budget' } }]);
		const allowed = await openAgentCharge({ agent: await agentOf(budget), callerId: null, ...CLAUDE });
		expect(allowed.billed).toBe(true);
	});

	it('stops at the budget and hands over to a free model', async () => {
		await fund(50);
		const agent = await agentOf(budget);
		const charge = await openAgentCharge({ agent, callerId: null, ...CLAUDE });
		await charge.settle({ ...CLAUDE, input: 0, output: 40_000 });
		await charge.close();
		expect(await openAgentCharge({ agent, callerId: null, ...CLAUDE })).toBeNull();
	});

	it('hands over to a free model when the owner has no credits', async () => {
		expect(await openAgentCharge({ agent: await agentOf(), callerId: userId, ...CLAUDE })).toBeNull();
	});
});

describe('the v1 messages API', () => {
	const event = { ...CLAUDE, free: false, costMicroUsd: 30_000, usage: TOKENS };

	it('charges a named paid model by the same rules', async () => {
		await fund(5);
		expect((await admitCall({ userId, agent: null, model: 'claude-opus-5' })).free).toBe(false);
		const r = await chargeCall({ userId, agentId: randomUUID(), callId: randomUUID(), event, model: 'claude-opus-5', free: false });
		expect(r.chargedUsd).toBeCloseTo(0.036, 6);
	});

	it('gives away a model a rule makes free, and refuses one a rule switches off', async () => {
		vi.stubEnv('AI_CHARGES', 'anthropic/*=free');
		expect((await admitCall({ userId, agent: null, model: 'claude-opus-5' })).free).toBe(false);
		expect((await chargeCall({ userId, agentId: randomUUID(), callId: randomUUID(), event, model: 'claude-opus-5', free: false })).chargedUsd).toBe(0);
		vi.stubEnv('AI_CHARGES', 'anthropic/*=off');
		await expect(admitCall({ userId, agent: null, model: 'claude-opus-5' })).rejects.toMatchObject({ code: 'model_off' });
	});
});
