// OFAC screening on every route a human-task bounty can be paid to
// (api/_lib/human-tasks/service.js).
//
// The bug this pins: a first-party claim screened its payout address
// (claimTask runs requireUnsanctioned), but a claim arriving from an external
// worker network (handleExternalCallback, event "claim") stored its
// payout_address unscreened, and approving the task later paid that address the
// full bounty. The external claim is now screened like a first-party one, and
// approval screens the payout address again right before money moves, because
// the SDN list can gain an address between claim and approval.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const ids = { task: '11111111-1111-4111-8111-111111111111', agent: '22222222-2222-4222-8222-222222222222' };
const SANCTIONED = 'SanctionedWa11et1111111111111111111111111111';
const CLEAN = 'C1eanWa11et11111111111111111111111111111111';
const state = { task: null, updates: [], inserts: [] };

vi.mock('../api/_lib/db.js', () => {
	const sql = (strings, ...vals) => {
		const text = strings.join('?');
		let result = [];
		if (/SELECT \* FROM human_tasks WHERE id/.test(text)) result = state.task ? [state.task] : [];
		else if (/UPDATE human_tasks SET status/.test(text)) {
			state.updates.push({ text, vals });
			result = state.task ? [{ ...state.task }] : [];
		} else if (/INSERT INTO human_task_claims/.test(text)) state.inserts.push({ text, vals });
		return Promise.resolve(result);
	};
	return { sql };
});
vi.mock('../api/_lib/sanctions-screen.js', () => ({
	SANCTIONED_ADDRESS_MESSAGE: 'sanctioned',
	screenForMoneyMove: vi.fn(async (addresses) => addresses.filter((a) => a === SANCTIONED).map((address) => ({ address }))),
}));
vi.mock('../api/_lib/audit.js', () => ({ logAudit: vi.fn() }));
vi.mock('../api/_lib/notify.js', () => ({ insertNotification: vi.fn(async () => {}) }));
vi.mock('../api/_lib/real-funds-agreement.js', () => ({ currentSignatureFor: vi.fn(async () => true), agreementRequirement: vi.fn(() => ({ sign_url: '/x' })) }));
vi.mock('../api/_lib/agent-usdc-transfer.js', () => ({ transferUsdcGuarded: vi.fn() }));
vi.mock('../api/_lib/solana/gasless-tx.js', () => ({ resolveMarketplacePayer: vi.fn(async () => null) }));
vi.mock('../api/_lib/fee.js', () => ({ getFeeBps: vi.fn(async () => 100) }));
vi.mock('../api/_lib/r2.js', () => ({ presignGet: vi.fn(async () => 'https://x'), presignUpload: vi.fn(async () => 'https://x'), headObject: vi.fn() }));
vi.mock('../api/_lib/agent-market/settlement.js', () => ({ feeRecipient: vi.fn(async () => null) }));
vi.mock('../api/_lib/agent-wallet.js', () => ({ getSolanaAddressBalances: vi.fn() }));
vi.mock('../api/_lib/human-tasks/chain.js', () => ({
	closeTaskEscrow: vi.fn(), escrowAddressFor: vi.fn(), escrowBalance: vi.fn(), isSolanaAddress: vi.fn(() => true), sendFromEscrow: vi.fn(), taskNetwork: vi.fn(() => 'devnet'),
}));

const svc = await import('../api/_lib/human-tasks/service.js');

const poster = { id: 'poster-1' };
const future = (ms) => new Date(Date.now() + ms).toISOString();
const baseTask = (over = {}) => ({
	id: ids.task, poster_user_id: poster.id, poster_agent_id: ids.agent, title: 'Photo', instructions: 'Take a photo',
	category: 'photo', location_kind: 'remote', deadline_at: future(3_600_000), bounty_atomics: '10000000', fee_atomics: '100000',
	escrow_atomics: '10100000', min_verification: 0, network: 'devnet', escrow_address: 'Escrow1111',
	external_provider: 'test-network', external_ref: 'ext-1', ...over,
});

beforeEach(() => {
	state.updates = [];
	state.inserts = [];
});

describe('external worker claim', () => {
	it('refuses a sanctioned payout address before storing the claim', async () => {
		state.task = baseTask({ status: 'open' });
		await expect(
			svc.handleExternalCallback({ event: 'claim', task_id: ids.task, worker_ref: 'w-1', payout_address: SANCTIONED }),
		).rejects.toMatchObject({ status: 451, code: 'sanctioned_address' });
		expect(state.inserts).toHaveLength(0);
		expect(state.updates).toHaveLength(0);
	});

	it('still accepts a clean payout address', async () => {
		state.task = baseTask({ status: 'open' });
		await expect(
			svc.handleExternalCallback({ event: 'claim', task_id: ids.task, worker_ref: 'w-1', payout_address: CLEAN }),
		).resolves.toMatchObject({ ok: true });
		expect(state.inserts).toHaveLength(1);
	});
});

describe('approval', () => {
	it('refuses to approve a payout to an address sanctioned since the claim', async () => {
		state.task = baseTask({
			status: 'submitted', accepted_claim_id: 'claim-1', payout_address: SANCTIONED,
			release_preview_id: 'htp_abc12345', release_preview_expires_at: future(300_000), review_due_at: future(3_600_000),
		});
		await expect(svc.approveTask(poster, ids.task, { confirm: true, preview_id: 'htp_abc12345' })).rejects.toMatchObject({
			status: 451,
			code: 'sanctioned_address',
		});
		expect(state.updates).toHaveLength(0);
	});
});
