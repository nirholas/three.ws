// A send that left the wallet is reported as sent, even when the bookkeeping
// after the broadcast fails (api/_lib/agent-commerce/{transfer,send}.js).
//
// The bug this pins: agentTransfer awaited updateCustodyEvent after the
// transfer had landed, and confirmSend awaited recordQuoteResult after
// sendNow returned, both outside any guard. A database blip at either point
// turned a landed payment into a thrown error. confirmBountyPayout treats any
// throw from confirmSend as "nothing moved" and reopens the bounty, so the
// poster could preview and pay the same winner again: a double payout from
// the agent wallet. An agent retrying a failed agent_send had the same hole.
//
// The real confirmSend, sendNow, agentTransfer and confirmBountyPayout run
// here. Only the chain (connection, submitProtected, the keypair), the spend
// guard's storage and the price feed are stand-ins.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Keypair } from '@solana/web3.js';

const h = vi.hoisted(() => ({
	custodyFails: 0,
	quoteResultFails: false,
	custodyCalls: [],
	released: [],
	submits: 0,
	bounty: null,
	sqlLog: [],
}));

const WINNER = Keypair.generate().publicKey.toBase58();
const AGENT_KEY = Keypair.generate();

vi.mock('../api/_lib/solana/connection.js', () => ({
	solanaConnection: () => ({ getBalance: async () => 50_000_000_000 }),
}));
vi.mock('../api/_lib/execution-engine.js', () => ({
	submitProtected: async () => {
		h.submits += 1;
		return { signature: `SIG${h.submits}` };
	},
}));
vi.mock('../api/_lib/agent-purchase.js', () => ({
	loadBuyerAgentKeypair: async () => ({ keypair: AGENT_KEY }),
}));
vi.mock('../api/_lib/agent-trade-guards.js', () => {
	class SpendLimitError extends Error {
		constructor(code, message) {
			super(message);
			this.code = code;
		}
	}
	return {
		SpendLimitError,
		SOL_FEE_HEADROOM_LAMPORTS: 10_000n,
		ATA_RENT_LAMPORTS: 2_039_280n,
		reserveSpendUsd: async () => ({ reservationId: 'res-1' }),
		releaseSpendReservation: async (id, reason) => h.released.push({ id, reason }),
		updateCustodyEvent: async (id, patch) => {
			h.custodyCalls.push({ id, patch });
			if (h.custodyFails > 0) {
				h.custodyFails -= 1;
				throw new Error('connection terminated unexpectedly');
			}
		},
		enforceDestinationAllowlist: async () => ({ state: 'active', entry: { label: 'winner' } }),
		countPriorSpendsTo: async () => 0,
		getDailySpendUsd: async () => 0,
		getSpendLimits: async () => ({ frozen: false, per_tx_usd: null, daily_usd: null }),
		validateSolanaAddress: (a) => a,
	};
});
vi.mock('../api/_lib/approvals.js', () => ({
	createApprovalRequest: async () => {
		throw new Error('no approval expected on a listed send');
	},
	runApproved: async () => ({}),
	TTL_MS: 3_600_000,
}));
vi.mock('../api/_lib/agent-commerce/quotes.js', () => ({
	consumeQuote: async ({ id }) => ({
		id,
		payload: { to: WINNER, asset: 'SOL', network: 'mainnet', atomics: '250000000', amount: '0.25', symbol: 'SOL', usd: 40 },
	}),
	createQuote: async () => ({ id: 'q-new' }),
	recordQuoteResult: async () => {
		if (h.quoteResultFails) throw new Error('could not write quote result');
	},
}));
vi.mock('../api/_lib/agent-commerce/assets.js', async (importActual) => ({
	...(await importActual()),
	atomicsToUsd: async () => 40,
}));
vi.mock('../api/_lib/db.js', () => {
	const sql = (strings, ...vals) => {
		const q = strings.join('?').replace(/\s+/g, ' ').trim();
		h.sqlLog.push(q);
		if (/FROM agent_identities/i.test(q)) return Promise.resolve([{ id: 'agent-1', user_id: 'user-1', name: 'Bot', meta: {} }]);
		if (/from bounties where id = \? and deleted_at is null/.test(q)) return Promise.resolve([{ ...h.bounty }]);
		if (/from bounty_submissions s where/.test(q)) {
			return Promise.resolve([{ id: 'sub-1', user_id: 'user-2', username: 'winner', address: WINNER }]);
		}
		if (/from agent_commerce_quotes/.test(q)) {
			return Promise.resolve([{ payload: { to: WINNER, asset: 'SOL', atomics: '250000000' } }]);
		}
		if (/update bounties set status = 'resolving'/.test(q)) {
			if (h.bounty.status !== 'open') return Promise.resolve([]);
			h.bounty.status = 'resolving';
			return Promise.resolve([{ id: h.bounty.id }]);
		}
		if (/update bounties set status = 'open'/.test(q)) {
			if (h.bounty.status === 'resolving') h.bounty.status = 'open';
			return Promise.resolve([]);
		}
		if (/update bounties set status = 'closed'/.test(q)) {
			h.bounty.status = 'closed';
			h.bounty.payout_signature = vals[1];
			return Promise.resolve([]);
		}
		return Promise.resolve([]);
	};
	sql.transaction = async (queries) => Promise.all(queries);
	return { sql };
});

const { confirmSend } = await import('../api/_lib/agent-commerce/send.js');
const { agentTransfer } = await import('../api/_lib/agent-commerce/transfer.js');
const { confirmBountyPayout } = await import('../api/_lib/coin-control/index.js');

beforeEach(() => {
	h.custodyFails = 0;
	h.quoteResultFails = false;
	h.custodyCalls = [];
	h.released = [];
	h.submits = 0;
	h.sqlLog = [];
	h.bounty = { id: 'b-1', user_id: 'user-1', agent_id: 'agent-1', status: 'open', reward_sol: '0.25', network: 'mainnet', title: 'Logo' };
});

describe('agentTransfer after the broadcast', () => {
	it('returns the signature and keeps the reservation when the custody update fails', async () => {
		h.custodyFails = 99;
		const out = await agentTransfer({
			agentId: 'agent-1', userId: 'user-1', network: 'mainnet', asset: 'SOL',
			recipient: WINNER, atomics: 250_000_000n, category: 'transfer',
		});
		expect(out.signature).toBe('SIG1');
		// The money moved: the reservation must keep counting against the cap.
		expect(h.released).toEqual([]);
	});

	it('retries the custody update once so a single blip still records the signature', async () => {
		h.custodyFails = 1;
		await agentTransfer({
			agentId: 'agent-1', userId: 'user-1', network: 'mainnet', asset: 'SOL',
			recipient: WINNER, atomics: 250_000_000n, category: 'transfer',
		});
		expect(h.custodyCalls).toHaveLength(2);
		expect(h.custodyCalls[1].patch).toMatchObject({ status: 'confirmed', signature: 'SIG1' });
	});
});

describe('confirmSend after the broadcast', () => {
	it('reports sent when recording the quote result fails', async () => {
		h.quoteResultFails = true;
		const out = await confirmSend({ agentId: 'agent-1', previewId: 'q-1' });
		expect(out.status).toBe('sent');
		expect(out.signature).toBe('SIG1');
	});
});

describe('bounty payout never reopens after the reward left the wallet', () => {
	it('closes the bounty when the custody update fails after the send', async () => {
		h.custodyFails = 99;
		const out = await confirmBountyPayout({ userId: 'user-1', bountyId: 'b-1', submissionId: 'sub-1', previewId: 'q-1' });
		expect(out.status).toBe('paid');
		expect(h.bounty.status).toBe('closed');
		expect(h.submits).toBe(1);
		await expect(
			confirmBountyPayout({ userId: 'user-1', bountyId: 'b-1', submissionId: 'sub-1', previewId: 'q-2' }),
		).rejects.toMatchObject({ code: 'bounty_not_open' });
		expect(h.submits).toBe(1);
	});

	it('closes the bounty when recording the quote result fails after the send', async () => {
		h.quoteResultFails = true;
		const out = await confirmBountyPayout({ userId: 'user-1', bountyId: 'b-1', submissionId: 'sub-1', previewId: 'q-1' });
		expect(out.status).toBe('paid');
		expect(h.bounty.status).toBe('closed');
	});
});
