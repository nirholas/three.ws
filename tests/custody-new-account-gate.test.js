// New accounts never get a platform-held key. Real modules on an in-process
// Postgres with the production schema: agent creation stays walletless, lazy
// provisioning answers 451, an account opened before the cutoff is unchanged,
// the master wallet POST refuses and inserts nothing, the agent marketplace
// hands a new-account buyer the agent walletless, and the implicit signer for a
// new-account agent is external.

import { beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const holder = vi.hoisted(() => ({ db: null, sessionUserId: null }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});
vi.mock('../api/_lib/auth.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, getSessionUser: async () => (holder.sessionUserId ? { id: holder.sessionUserId } : null) };
});
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: async () => true }));
vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const ok = async () => ({ success: true, limit: 100, remaining: 99, reset: 0 });
	return { ...actual, limits: new Proxy({}, { get: () => ok }), clientIp: () => '127.0.0.1' };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.JWT_SECRET ||= 'test-jwt-secret-custody-gate';

const OLD = '2026-11-30T12:00:00Z';
const NEW = '2026-12-02T00:00:01Z';

let policy, agentCreate, agentWallet, signing, market, masterWallet, http;

async function makeUser(createdAt) {
	const email = `u${Math.random().toString(36).slice(2)}@example.test`;
	const [row] = await holder.db.sql`insert into users (email, created_at) values (${email}, ${createdAt}) returning id`;
	return row.id;
}
async function makeAgent(userId, meta = {}) {
	const [row] = await holder.db.sql`
		insert into agent_identities (user_id, name, meta) values (${userId}, 'gate test agent', ${JSON.stringify(meta)}::jsonb) returning id
	`;
	return row.id;
}
async function agentRow(id) {
	const [row] = await holder.db.sql`select wallet_address, meta from agent_identities where id = ${id}`;
	return row;
}

function fakeRes() {
	const res = {
		statusCode: 200,
		headers: {},
		body: '',
		headersSent: false,
		writableEnded: false,
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		writeHead(code, h) { this.statusCode = code; Object.assign(this.headers, h || {}); },
		end(b) { this.body = b ? String(b) : ''; this.headersSent = true; this.writableEnded = true; },
	};
	return res;
}

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	policy = await import('../api/_lib/custody-policy.js');
	agentCreate = await import('../api/_lib/agent-create.js');
	agentWallet = await import('../api/_lib/agent-wallet.js');
	signing = await import('../api/_lib/custody/signing.js');
	market = await import('../api/_lib/agent-market/custody.js');
	masterWallet = (await import('../api/user/wallet/index.js')).default;
	http = await import('../api/_lib/http.js');
}, 120_000);

beforeEach(() => policy.resetCustodyPolicyCache());

describe('agent creation', () => {
	it('creates a new-account agent walletless, without calling the generators', async () => {
		const userId = await makeUser(NEW);
		const out = await agentCreate.mintAgentWalletMeta({ userId });
		expect(out).toEqual({ walletAddress: null, meta: {} });

		const created = await agentCreate.createAgentIdentity({ userId, name: 'Walletless Agent' });
		expect(created.agent.id).toBeTruthy();
		const row = await agentRow(created.agent.id);
		expect(row.wallet_address).toBeNull();
		expect(row.meta.encrypted_solana_secret).toBeUndefined();
		expect(row.meta.encrypted_wallet_key).toBeUndefined();
		expect(row.meta.solana_address).toBeUndefined();
	});

	it('still mints both wallets for an account opened before the cutoff', async () => {
		const userId = await makeUser(OLD);
		const created = await agentCreate.createAgentIdentity({ userId, name: 'Custodial Agent' });
		const row = await agentRow(created.agent.id);
		expect(row.wallet_address).toMatch(/^0x[0-9a-fA-F]{40}$/);
		expect(typeof row.meta.encrypted_wallet_key).toBe('string');
		expect(typeof row.meta.solana_address).toBe('string');
		expect(typeof row.meta.encrypted_solana_secret).toBe('string');
	});

	it('treats a missing owner as a new account', async () => {
		expect(await agentCreate.mintAgentWalletMeta()).toEqual({ walletAddress: null, meta: {} });
	});
});

describe('lazy provisioning', () => {
	it('refuses a new-account agent with a 451 product_closed and writes nothing', async () => {
		const agentId = await makeAgent(await makeUser(NEW));
		for (const call of [
			() => agentWallet.ensureAgentWallet(agentId),
			() => agentWallet.getOrCreateAgentSolanaWallet(agentId),
			() => agentWallet.getOrCreateAgentEvmWallet(agentId),
			() => agentWallet.provisionAgentWallets(agentId),
		]) {
			await expect(call()).rejects.toMatchObject({ status: 451, code: 'product_closed', product: 'platform_custody' });
		}
		const row = await agentRow(agentId);
		expect(row.wallet_address).toBeNull();
		expect(row.meta).toEqual({});
	});

	it('mints for an old-account agent, and a repeat call returns the same wallet', async () => {
		const agentId = await makeAgent(await makeUser(OLD));
		const first = await agentWallet.ensureAgentWallet(agentId);
		expect(first.created).toBe(true);
		const again = await agentWallet.ensureAgentWallet(agentId);
		expect(again).toEqual({ address: first.address, created: false });
		const evm = await agentWallet.getOrCreateAgentEvmWallet(agentId);
		expect(evm.created).toBe(true);
	});

	it('never blocks reading a wallet a new-account agent already has', async () => {
		const meta = { solana_address: '11111111111111111111111111111112', encrypted_solana_secret: 'x' };
		const agentId = await makeAgent(await makeUser(NEW), meta);
		await expect(agentWallet.getOrCreateAgentSolanaWallet(agentId)).resolves.toEqual({
			address: '11111111111111111111111111111112',
			created: false,
		});
	});
});

describe('implicit signer', () => {
	it('defaults a new-account agent to external and an old-account agent to platform', async () => {
		const newAgent = await makeAgent(await makeUser(NEW));
		const oldAgent = await makeAgent(await makeUser(OLD));
		expect((await signing.getAgentSigner(newAgent)).mode).toBe('external');
		expect((await signing.getAgentSigner(oldAgent)).mode).toBe('platform');
		expect(signing.publicSigner(await signing.getAgentSigner(newAgent)).custodial).toBe(false);
	});

	it('keeps an explicit signer row as written', async () => {
		const userId = await makeUser(NEW);
		const agentId = await makeAgent(userId);
		await holder.db.sql`insert into agent_signers (agent_id, user_id, mode, external_pubkey) values (${agentId}, ${userId}, 'external', 'ownerkey')`;
		const row = await signing.getAgentSigner(agentId);
		expect(row.external_pubkey).toBe('ownerkey');
	});
});

describe('master wallet', () => {
	function post() {
		return { method: 'POST', url: '/api/user/wallet', headers: {}, query: {}, on() {} };
	}

	it('answers a new account 451 with the policy message and inserts nothing', async () => {
		const userId = await makeUser(NEW);
		holder.sessionUserId = userId;
		const res = fakeRes();
		await masterWallet(post(), res);
		expect(res.statusCode).toBe(451);
		const body = JSON.parse(res.body);
		expect(body.error).toBe('product_closed');
		expect(body.product).toBe('platform_custody');
		expect(body.error_description).toMatch(/new accounts use their own wallet/i);
		const rows = await holder.db.sql`select 1 from master_wallets where user_id = ${userId}`;
		expect(rows.length).toBe(0);
	});

	it('still creates the wallet for an old account', async () => {
		const userId = await makeUser(OLD);
		holder.sessionUserId = userId;
		const res = fakeRes();
		await masterWallet(post(), res);
		expect(res.statusCode).toBe(201);
		const rows = await holder.db.sql`select 1 from master_wallets where user_id = ${userId}`;
		expect(rows.length).toBe(1);
	});
});

describe('451 reaches the client from every boundary', () => {
	it('wrap() answers a thrown ProductClosedError with 451, its message and detail', async () => {
		const agentId = await makeAgent(await makeUser(NEW));
		const handler = http.wrap(async () => {
			await agentWallet.ensureAgentWallet(agentId);
		});
		const res = fakeRes();
		await handler({ method: 'GET', url: '/x', headers: {}, on() {} }, res);
		expect(res.statusCode).toBe(451);
		const body = JSON.parse(res.body);
		expect(body.error).toBe('product_closed');
		expect(body.info_path).toBe('/legal/closed-products');
		expect(body.error_description).toMatch(/withdrawals are never blocked/i);
	});

	it('serverError() passes a refusal through instead of a 500', async () => {
		const agentId = await makeAgent(await makeUser(NEW));
		const err = await agentWallet.ensureAgentWallet(agentId).catch((e) => e);
		const res = fakeRes();
		http.serverError(res, 500, 'provision_failed', err);
		expect(res.statusCode).toBe(451);
		expect(JSON.parse(res.body).error).toBe('product_closed');
	});
});

describe('agent marketplace transfer', () => {
	async function transferFixture({ buyerCreatedAt }) {
		const sellerId = await makeUser(OLD);
		const buyerId = await makeUser(buyerCreatedAt);
		const sealed = await agentWallet.generateSolanaAgentWallet();
		const evm = await agentWallet.generateAgentWallet();
		const agentId = await makeAgent(sellerId, {
			solana_address: sealed.address,
			encrypted_solana_secret: sealed.encrypted_secret,
			encrypted_wallet_key: evm.encrypted_key,
		});
		await holder.db.sql`update agent_identities set wallet_address = ${evm.address} where id = ${agentId}`;
		const [listing] = await holder.db.sql`
			insert into agent_listings (agent_id, seller_user_id, min_bid_usdc_atomics, expires_at, payout_address, escrow_address, status)
			values (${agentId}, ${sellerId}, 1000000, now() + interval '1 day', 'sellerpayout', 'escrowaddr', 'settling') returning id
		`;
		const [bid] = await holder.db.sql`
			insert into agent_listing_bids (listing_id, bidder_user_id, amount_atomics, status, funding_source, funding_address)
			values (${listing.id}, ${buyerId}, 2000000, 'accepted', 'connected_wallet', 'buyerwallet') returning id
		`;
		const [transfer] = await holder.db.sql`
			insert into agent_transfers (listing_id, bid_id, agent_id, buyer_user_id, seller_user_id, currency, amount_atomics, fee_atomics, seller_net_atomics)
			values (${listing.id}, ${bid.id}, ${agentId}, ${buyerId}, ${sellerId}, 'USDC', 2000000, 0, 2000000) returning *
		`;
		const [agent] = await holder.db.sql`select * from agent_identities where id = ${agentId}`;
		return { transfer, agent, agentId, sealed, evm };
	}

	it('hands a new-account buyer the agent walletless and destroys the old keys', async () => {
		const { transfer, agent, agentId, sealed } = await transferFixture({ buyerCreatedAt: NEW });
		const pending = await market.prepareNewKeys(transfer, agent);
		expect(pending.walletless).toBe(true);
		expect(pending.solana_address).toBeNull();
		expect(pending.encrypted_solana_secret).toBeUndefined();
		expect(pending.old_solana_address).toBe(sealed.address);

		// Re-running the step is idempotent and does not mint.
		const [t2] = await holder.db.sql`select * from agent_transfers where id = ${transfer.id}`;
		expect((await market.prepareNewKeys(t2, agent)).walletless).toBe(true);

		const swapped = await market.swapKeys({ transfer: t2, agent });
		expect(swapped.swapped).toBe(true);
		const row = await agentRow(agentId);
		expect(row.wallet_address).toBeNull();
		expect(row.meta.solana_address).toBeUndefined();
		expect(row.meta.encrypted_solana_secret).toBeUndefined();
		expect(row.meta.encrypted_wallet_key).toBeUndefined();
		expect(row.meta.solana_wallet_history.at(-1).address).toBe(sealed.address);

		const [t3] = await holder.db.sql`select * from agent_transfers where id = ${transfer.id}`;
		const [agentAfter] = await holder.db.sql`select * from agent_identities where id = ${agentId}`;
		const record = await market.destroyOldKey({ transfer: t3, agent: agentAfter });
		expect(record.walletless).toBe(true);
		expect(record.new_address).toBeNull();
		const [t4] = await holder.db.sql`select rotation from agent_transfers where id = ${transfer.id}`;
		expect(t4.rotation.pending).toBeUndefined();
		expect(t4.rotation.keys.walletless).toBe(true);
	});

	it('still rotates to fresh custodial keys for an old-account buyer', async () => {
		const { transfer, agent } = await transferFixture({ buyerCreatedAt: OLD });
		const pending = await market.prepareNewKeys(transfer, agent);
		expect(pending.walletless).toBeUndefined();
		expect(typeof pending.solana_address).toBe('string');
		expect(typeof pending.encrypted_solana_secret).toBe('string');
		expect(typeof pending.encrypted_evm_key).toBe('string');
	});
});
