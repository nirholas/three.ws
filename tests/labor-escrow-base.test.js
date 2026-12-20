// USDC jobs on Base (api/_lib/labor-escrow-base.js + api/_lib/labor-base-jobs.js):
// the mapping from the labor escrow state machine onto AuthCaptureEscrow
// actions. Every path is driven through the real flow functions and the real
// ledger SQL (PGlite with both labor escrow migrations applied, the Base one
// twice), against an in-process escrow that keeps AuthCaptureEscrow's
// paymentState arithmetic and reverts. The hirer signs real EIP-712 typed data
// with a fresh key; receipts are signed with a fresh receipt key.
//
// Checked: each path sends the right escrow action exactly once, a retry or a
// second sweep sends nothing, a capture that landed without being recorded is
// reconciled instead of repeated, and the hash-chained trail stays intact.

import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keypair } from '@solana/web3.js';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const h = vi.hoisted(() => ({ db: null, verify: { pass: true, reason: 'meets the spec', verifier: 'llm' }, attester: null, notes: [] }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => h.db.sql(...args) };
});
vi.mock('../api/_lib/labor-match.js', () => ({ verifyDeliverable: vi.fn(async () => ({ ...h.verify, score: h.verify.pass ? 1 : 0 })) }));
vi.mock('../api/_lib/attest-event.js', () => ({ loadAttesterKeypair: () => h.attester }));
vi.mock('../api/_lib/notify.js', () => ({ insertNotification: vi.fn(async (userId, type, payload) => { h.notes.push({ userId, type, payload }); }) }));

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.X402_RECEIPT_SIGNING_KEY = generatePrivateKey();

const {
	escrowPlan, refundsCaptured, normalizeMilestones, usdToUnits, unitsToUsd, jobWindows, buildJobTerms,
	verifyHirerSignature, baseJobsConfig, SIGN_WINDOW_SECONDS,
} = await import('../api/_lib/labor-escrow-base.js');
const jobs = await import('../api/_lib/labor-base-jobs.js');
const { getCase, trailFor } = await import('../api/_lib/labor-escrow-ledger.js');
const { verifyChain, ATTEST_GRACE_SECONDS, ARBITER_WINDOW_SECONDS, EscrowError } = await import('../api/_lib/labor-escrow-machine.js');
const { paymentInfoHash, receiveAuthorizationTypedData, deserializePaymentInfo } = await import('../api/_lib/agent-tab/escrow.js');

const CHAIN = 84532;
const fresh = () => privateKeyToAccount(generatePrivateKey());

// ── An in-process AuthCaptureEscrow: paymentState arithmetic and its reverts ──
function simEscrow(operatorAddress) {
	const payments = new Map();
	const calls = [];
	let nonce = 0;
	const hash = (pi) => paymentInfoHash(pi, CHAIN);
	const tx = () => `0x${(++nonce).toString(16).padStart(64, '0')}`;
	const now = () => Math.floor(Date.now() / 1000);
	const op = {
		address: operatorAddress,
		async state(pi) {
			const p = payments.get(hash(pi));
			return { hasCollectedPayment: !!p, capturableAmount: p?.capturable ?? 0n, refundableAmount: p?.refundable ?? 0n };
		},
		async authorize(pi, signature, amount = pi.maxAmount) {
			calls.push(['authorize', BigInt(amount)]);
			if (payments.has(hash(pi))) throw new Error('PaymentAlreadyCollected');
			if (now() >= pi.preApprovalExpiry) throw new Error('AfterPreApprovalExpiry');
			payments.set(hash(pi), { capturable: BigInt(amount), refundable: 0n });
			return { hash: tx() };
		},
		async capture(pi, amount) {
			calls.push(['capture', BigInt(amount)]);
			const p = payments.get(hash(pi));
			if (now() >= pi.authorizationExpiry) throw new Error('AfterAuthorizationExpiry');
			if (!p || BigInt(amount) > p.capturable) throw new Error('InsufficientAuthorization');
			p.capturable -= BigInt(amount);
			p.refundable += BigInt(amount);
			return { hash: tx() };
		},
		async void(pi) {
			calls.push(['void', payments.get(hash(pi))?.capturable ?? 0n]);
			const p = payments.get(hash(pi));
			if (!p || p.capturable === 0n) throw new Error('ZeroAuthorization');
			p.capturable = 0n;
			return { hash: tx() };
		},
		async refund(pi, amount) {
			calls.push(['refund', BigInt(amount)]);
			const p = payments.get(hash(pi));
			if (now() >= pi.refundExpiry) throw new Error('AfterRefundExpiry');
			if (!p || BigInt(amount) > p.refundable) throw new Error('RefundExceedsCapture');
			p.refundable -= BigInt(amount);
			return { hash: tx() };
		},
	};
	return { op, calls, payments, operator: { chainId: CHAIN, op, publicClient: null } };
}

const DDL = `
	create table agent_identities (
		id uuid primary key default gen_random_uuid(), user_id uuid, name text, wallet_address text,
		chain_id integer, erc8004_agent_id text, erc8004_registry text, meta jsonb default '{}'::jsonb, deleted_at timestamptz
	);
	create table agent_paid_services (agent_id uuid, payout_address text, archived_at timestamptz);
`;

const POSTER_USER = '11111111-1111-4111-8111-111111111111';
const WORKER_USER = '22222222-2222-4222-8222-222222222222';
const STRANGER = '33333333-3333-4333-8333-333333333333';
let posterAgent;
let workerAgent;
let workerWallet;
let hirer;
let sim;

beforeAll(async () => {
	h.attester = Keypair.generate();
	h.db = createPgliteSql();
	const migrations = new URL('../api/_lib/migrations/', import.meta.url);
	await h.db.exec(DDL);
	await h.db.exec(readFileSync(new URL('20261023180000_labor_escrow_cases.sql', migrations), 'utf8'));
	const baseSql = readFileSync(new URL('20261218130000_labor_escrow_base.sql', migrations), 'utf8');
	await h.db.exec(baseSql);
	await h.db.exec(baseSql); // idempotent
}, 60_000);

beforeEach(async () => {
	h.verify = { pass: true, reason: 'meets the spec', verifier: 'llm' };
	h.notes = [];
	workerWallet = fresh().address;
	hirer = fresh();
	const [p] = (await h.db.query(`insert into agent_identities (user_id, name) values ($1, 'hirer bot') returning id`, [POSTER_USER]));
	const [w] = (await h.db.query(
		`insert into agent_identities (user_id, name, wallet_address, chain_id, erc8004_agent_id, erc8004_registry)
		 values ($1, 'worker bot', $2, $3, '42', '0x8004A818BFB912233c491871b3d84c89A494BD9e') returning id`,
		[WORKER_USER, workerWallet, CHAIN],
	));
	posterAgent = p.id;
	workerAgent = w.id;
	sim = simEscrow(fresh().address);
});

const MILESTONES = [{ title: 'Draft the rig', amountUsd: '1' }, { title: 'Final animation', amountUsd: '2' }];

async function postAndFund({ evaluator = 'poster', disputeWindowSeconds = 0, milestones = MILESTONES, deadline } = {}) {
	const { job, typedData } = await jobs.postJob({
		userId: POSTER_USER, posterAgentId: posterAgent, workerAgentId: workerAgent, payer: hirer.address,
		title: 'Rig and animate a robot', spec: 'Deliver a rigged GLB with a walk cycle.', milestones,
		deadline: deadline || new Date(Date.now() + 3 * 86_400_000).toISOString(), evaluator, disputeWindowSeconds,
		operator: sim.operator,
	});
	const pi = deserializePaymentInfo(job.payment_info);
	const signature = await hirer.signTypedData(receiveAuthorizationTypedData(pi, CHAIN));
	expect(typedData.message.value).toBe(pi.maxAmount.toString());
	const funded = await jobs.fundJob({ userId: POSTER_USER, jobId: job.id, signature, operator: sim.operator });
	return { job: funded.job, c: funded.case, pi, signature };
}

const kinds = () => sim.calls.map(([k]) => k);
const amounts = (kind) => sim.calls.filter(([k]) => k === kind).map(([, a]) => a);

async function sweepTwice() {
	const a = await jobs.sweepBaseCases({ operator: sim.operator });
	const before = sim.calls.length;
	const b = await jobs.sweepBaseCases({ operator: sim.operator });
	expect(sim.calls.length).toBe(before); // a second sweep sends nothing
	return { a, b };
}

async function expectTrailIntact(caseId) {
	const { events, chain } = await trailFor(caseId);
	expect(chain.ok).toBe(true);
	expect(verifyChain(events).ok).toBe(true);
	return events.map((e) => e.event);
}

describe('amounts and terms', () => {
	it('parses USD strictly into USDC base units', () => {
		expect(usdToUnits('3')).toBe(3_000_000n);
		expect(usdToUnits('0.01')).toBe(10_000n);
		expect(usdToUnits(1.5)).toBe(1_500_000n);
		expect(usdToUnits('1e3')).toBeNull();
		expect(usdToUnits('-1')).toBeNull();
		expect(unitsToUsd(2_500_000n)).toBe('2.5');
	});

	it('validates milestones', () => {
		expect(normalizeMilestones(MILESTONES)).toEqual([
			{ title: 'Draft the rig', amount_units: '1000000' },
			{ title: 'Final animation', amount_units: '2000000' },
		]);
		expect(() => normalizeMilestones([])).toThrow(EscrowError);
		expect(() => normalizeMilestones([{ title: 'x', amountUsd: '0.001' }])).toThrow(/at least 0.01/);
		expect(() => normalizeMilestones([{ title: '', amountUsd: '1' }])).toThrow(/title/);
		expect(() => normalizeMilestones([{ title: 'x', amountUsd: '10001' }])).toThrow(/10,000/);
	});

	it('keeps the authorization alive past the latest possible release', () => {
		const now = 1_800_000_000;
		const deadlineAt = new Date((now + 86_400) * 1000).toISOString();
		const w = jobWindows({ now, deadlineAt, disputeWindowSeconds: 86_400 });
		const latestRelease = now + 86_400 + ATTEST_GRACE_SECONDS + 86_400 + ARBITER_WINDOW_SECONDS;
		expect(w.authorizationExpiry).toBeGreaterThan(latestRelease);
		expect(w.refundExpiry).toBeGreaterThanOrEqual(w.authorizationExpiry + 86_400);
	});

	it('builds per-job terms: the worker is the receiver, no fee leg, a 30 minute signing window', () => {
		const now = 1_800_000_000;
		const worker = fresh().address;
		const pi = buildJobTerms({
			chainId: CHAIN, operator: fresh().address, payer: fresh().address, receiver: worker, budgetUnits: 3_000_000n,
			deadlineAt: new Date((now + 86_400) * 1000).toISOString(), disputeWindowSeconds: 3600, now,
		});
		expect(pi.receiver).toBe(worker);
		expect(pi.maxAmount).toBe(3_000_000n);
		expect([pi.minFeeBps, pi.maxFeeBps]).toEqual([0, 0]);
		expect(pi.preApprovalExpiry).toBe(now + SIGN_WINDOW_SECONDS);
		expect(() => buildJobTerms({
			chainId: CHAIN, operator: fresh().address, payer: 'nope', receiver: worker, budgetUnits: 1n,
			deadlineAt: new Date((now + 86_400) * 1000).toISOString(), disputeWindowSeconds: 0, now,
		})).toThrow(/payer/);
	});

	it('verifies the hirer signature off-chain and rejects anyone else', async () => {
		const now = Math.floor(Date.now() / 1000);
		const payer = fresh();
		const pi = buildJobTerms({
			chainId: CHAIN, operator: fresh().address, payer: payer.address, receiver: fresh().address, budgetUnits: 1_000_000n,
			deadlineAt: new Date((now + 86_400) * 1000).toISOString(), disputeWindowSeconds: 0, now,
		});
		const td = receiveAuthorizationTypedData(pi, CHAIN);
		expect(await verifyHirerSignature({ paymentInfo: pi, chainId: CHAIN, signature: await payer.signTypedData(td) })).toBe(true);
		expect(await verifyHirerSignature({ paymentInfo: pi, chainId: CHAIN, signature: await fresh().signTypedData(td) })).toBe(false);
		expect(await verifyHirerSignature({ paymentInfo: pi, chainId: CHAIN, signature: 'junk' })).toBe(false);
	});

	it('is off without an operator key, and on with a fresh one (Base Sepolia by default)', () => {
		expect(baseJobsConfig({})).toBeNull();
		expect(baseJobsConfig({ LABOR_BASE_OPERATOR_KEY: 'not-a-key' })).toBeNull();
		const cfg = baseJobsConfig({ LABOR_BASE_OPERATOR_KEY: generatePrivateKey() });
		expect(cfg.chainId).toBe(84532);
		expect(cfg.rpcUrl).toBe('https://sepolia.base.org');
		expect(baseJobsConfig({ LABOR_BASE_OPERATOR_KEY: generatePrivateKey(), LABOR_BASE_CHAIN_ID: '1' })).toBeNull();
	});
});

describe('the mapping (escrowPlan)', () => {
	const pi = { authorizationExpiry: 2_000_000_000, refundExpiry: 2_100_000_000 };
	const ms = [{ amount_units: '1000000' }, { amount_units: '2000000' }];
	const base = { payment_info: pi, capture_txs: [], refund_txs: [], void_tx: null };
	const onchain = (capturable, refundable) => ({ capturableAmount: capturable, refundableAmount: refundable });
	const NOW = 1_900_000_000;
	const plan = (c, st, opts = {}) => escrowPlan({ ...base, ...c }, ms, st, { now: NOW, ...opts }).actions.map((a) => `${a.kind}${a.reconcile ? '*' : ''}:${a.amount}${a.index != null ? `#${a.index}` : ''}${a.reason ? `(${a.reason})` : ''}`);

	it('a live job does nothing on its own and captures one accepted milestone', () => {
		expect(plan({ state: 'working' }, onchain(3_000_000n, 0n))).toEqual([]);
		expect(plan({ state: 'working' }, onchain(3_000_000n, 0n), { acceptIndex: 0 })).toEqual(['capture:1000000#0']);
		expect(plan({ state: 'working', capture_txs: [{ milestone: 0, amount_units: '1000000' }] }, onchain(2_000_000n, 1_000_000n), { acceptIndex: 0 })).toEqual([]);
		expect(plan({ state: 'attested' }, onchain(3_000_000n, 0n), { acceptIndex: 0 })).toEqual([]);
	});

	it('released captures every unpaid milestone, then nothing', () => {
		expect(plan({ state: 'released' }, onchain(3_000_000n, 0n))).toEqual(['capture:1000000#0', 'capture:2000000#1']);
		expect(plan({ state: 'released', capture_txs: [{ milestone: 0, amount_units: '1000000' }] }, onchain(2_000_000n, 1_000_000n))).toEqual(['capture:2000000#1']);
		const done = escrowPlan({ ...base, state: 'released', capture_txs: [{ milestone: 0, amount_units: '1000000' }, { milestone: 1, amount_units: '2000000' }] }, ms, onchain(0n, 3_000_000n), { now: NOW });
		expect(done).toEqual({ actions: [], done: true });
	});

	it('refunded voids what is held and keeps accepted milestones paid', () => {
		for (const outcome of ['fail', 'deadline', 'cancel', 'attest_timeout', 'arbiter_timeout']) {
			expect(plan({ state: 'refunded', outcome, capture_txs: [{ milestone: 0, amount_units: '1000000' }] }, onchain(2_000_000n, 1_000_000n))).toEqual(['void:2000000']);
		}
		expect(plan({ state: 'refunded', outcome: 'fail', dispute: { by: 'worker' }, resolution: { verdict: 'fail' } }, onchain(3_000_000n, 0n))).toEqual(['void:3000000']);
	});

	it('a dispute the hirer won, or a moderator refund, also refunds what was captured', () => {
		const won = { state: 'refunded', outcome: 'fail', dispute: { by: 'poster' }, resolution: { verdict: 'fail' }, capture_txs: [{ milestone: 0, amount_units: '1000000' }] };
		expect(refundsCaptured(won)).toBe(true);
		expect(plan(won, onchain(2_000_000n, 1_000_000n))).toEqual(['void:2000000', 'refund:1000000']);
		expect(plan({ ...won, outcome: 'moderator_refund', dispute: null, resolution: null }, onchain(2_000_000n, 1_000_000n))).toEqual(['void:2000000', 'refund:1000000']);
		expect(plan({ ...won, void_tx: '0xv', refund_txs: [{ amount_units: '1000000' }] }, onchain(0n, 0n))).toEqual([]);
		expect(plan(won, onchain(0n, 1_000_000n), { now: pi.refundExpiry })).toEqual(['blocked:1000000(refund_window_closed)']);
	});

	it('recognises actions the chain already shows instead of repeating them', () => {
		expect(plan({ state: 'released' }, onchain(2_000_000n, 1_000_000n))).toEqual(['capture*:1000000#0', 'capture:2000000#1']);
		expect(plan({ state: 'refunded', outcome: 'fail' }, onchain(0n, 0n))).toEqual([]);
		const won = { state: 'refunded', outcome: 'moderator_refund', void_tx: '0xv', capture_txs: [{ milestone: 0, amount_units: '1000000' }] };
		expect(plan(won, onchain(0n, 0n))).toEqual(['refund*:1000000']);
	});

	it('a release past the authorization expiry cannot capture, so it voids back to the hirer', () => {
		expect(plan({ state: 'released' }, onchain(3_000_000n, 0n), { now: pi.authorizationExpiry })).toEqual(['blocked:1000000#0(authorization_expired)', 'void:3000000']);
	});
});

describe('a Base job through the state machine', () => {
	it('funds once: bad signatures are refused, a retried fund sends nothing', async () => {
		const { job } = await jobs.postJob({
			userId: POSTER_USER, posterAgentId: posterAgent, workerAgentId: workerAgent, payer: hirer.address,
			title: 'Rig a robot', spec: 'Deliver a rigged GLB.', milestones: MILESTONES, evaluator: 'poster', operator: sim.operator,
		});
		expect(job.worker_erc8004.id).toBe(`eip155:84532:0x8004A818BFB912233c491871b3d84c89A494BD9e:42`);
		expect(job.receiver).toBe(workerWallet);
		const pi = deserializePaymentInfo(job.payment_info);
		const td = receiveAuthorizationTypedData(pi, CHAIN);
		await expect(jobs.fundJob({ userId: STRANGER, jobId: job.id, signature: '0x', operator: sim.operator })).rejects.toMatchObject({ code: 'forbidden' });
		await expect(jobs.fundJob({ userId: POSTER_USER, jobId: job.id, signature: await fresh().signTypedData(td), operator: sim.operator })).rejects.toMatchObject({ code: 'bad_signature' });
		const signature = await hirer.signTypedData(td);
		const first = await jobs.fundJob({ userId: POSTER_USER, jobId: job.id, signature, operator: sim.operator });
		expect(first.case.state).toBe('working');
		expect(first.case.rail).toBe('base');
		expect(first.case.authorize_tx).toMatch(/^0x/);
		const again = await jobs.fundJob({ userId: POSTER_USER, jobId: job.id, signature, operator: sim.operator });
		expect(again.case.id).toBe(first.case.id);
		expect(kinds()).toEqual(['authorize']);
		expect(await expectTrailIntact(first.case.id)).toEqual(['fund', 'award']);
	});

	it('pass: milestone 1 paid early, milestone 2 on release, each exactly once, with signed receipts', async () => {
		const { job, c } = await postAndFund();
		const m1 = await jobs.acceptMilestone({ userId: POSTER_USER, jobId: job.id, index: 0, operator: sim.operator });
		expect(m1.sent).toHaveLength(1);
		const retry = await jobs.acceptMilestone({ userId: POSTER_USER, jobId: job.id, index: 0, operator: sim.operator });
		expect(retry.sent).toHaveLength(0);
		await expect(jobs.acceptMilestone({ userId: WORKER_USER, jobId: job.id, index: 1, operator: sim.operator })).rejects.toMatchObject({ code: 'forbidden' });

		await jobs.deliverJob({ userId: WORKER_USER, jobId: job.id, deliverable: 'rigged.glb with a 1.2 s walk cycle' });
		await jobs.attestJob({ userId: POSTER_USER, jobId: job.id, input: { verdict: 'pass' } });
		await sweepTwice();

		expect(kinds()).toEqual(['authorize', 'capture', 'capture']);
		expect(amounts('capture')).toEqual([1_000_000n, 2_000_000n]);
		const done = await getCase(c.id);
		expect(done.state).toBe('released');
		expect(done.paid_at).not.toBeNull();
		expect(String(done.captured_units)).toBe('3000000');
		for (const [i, cap] of done.capture_txs.entries()) {
			expect(cap.milestone).toBe(i);
			expect(cap.receipt.format).toBe('eip712');
			expect(cap.receipt.payload.transaction).toBe(cap.tx);
			expect(cap.receipt.payload.network).toBe('eip155:84532');
			const url = new URL(cap.receipt.payload.resourceUrl);
			expect(url.searchParams.get('jobId')).toBe(job.id);
			expect(url.searchParams.get('milestone')).toBe(String(i + 1));
			expect(url.searchParams.get('amount')).toBe(cap.amount_units);
			expect(url.searchParams.get('agent')).toBe(job.worker_erc8004.id);
		}
		expect(await expectTrailIntact(c.id)).toEqual(['fund', 'award', 'capture', 'deliver', 'attest', 'cooldown_pass', 'capture', 'payout']);
		const view = await jobs.baseJobView(job.id, POSTER_USER);
		expect(view.milestones.map((m) => m.paid)).toEqual([true, true]);
		expect(view.escrow.state).toBe('released');
	});

	it('fail: the unpaid milestone is voided back once; the accepted one stays paid', async () => {
		const { job, c } = await postAndFund();
		await jobs.acceptMilestone({ userId: POSTER_USER, jobId: job.id, index: 0, operator: sim.operator });
		await jobs.deliverJob({ userId: WORKER_USER, jobId: job.id, deliverable: 'half a rig' });
		await jobs.attestJob({ userId: POSTER_USER, jobId: job.id, input: { verdict: 'fail', reasonCode: 'incomplete' } });
		await sweepTwice();
		expect(kinds()).toEqual(['authorize', 'capture', 'void']);
		expect(amounts('void')).toEqual([2_000_000n]);
		const done = await getCase(c.id);
		expect(done.state).toBe('refunded');
		expect(done.void_tx).toMatch(/^0x/);
		expect(done.paid_at).not.toBeNull();
		expect(await expectTrailIntact(c.id)).toEqual(['fund', 'award', 'capture', 'deliver', 'attest', 'cooldown_fail', 'void', 'payout']);
	});

	it('the hirer disputes a pass and wins: void the rest, refund the captured milestone, once', async () => {
		const { job, c } = await postAndFund({ disputeWindowSeconds: 3600 });
		await jobs.acceptMilestone({ userId: POSTER_USER, jobId: job.id, index: 0, operator: sim.operator });
		await jobs.deliverJob({ userId: WORKER_USER, jobId: job.id, deliverable: 'a rig that does not walk' });
		await jobs.attestJob({ userId: POSTER_USER, jobId: job.id, input: { verdict: 'pass' } });
		h.verify = { pass: false, reason: 'no walk cycle', verifier: 'llm' };
		const disputed = await jobs.disputeJob({ userId: POSTER_USER, jobId: job.id, reason: 'The walk cycle is missing entirely.' });
		expect(disputed.state).toBe('refunded'); // platform recheck ruled for the hirer
		await sweepTwice();
		expect(kinds()).toEqual(['authorize', 'capture', 'void', 'refund']);
		expect(amounts('refund')).toEqual([1_000_000n]);
		const done = await getCase(c.id);
		expect(String(done.refunded_units)).toBe('1000000');
		expect(done.paid_at).not.toBeNull();
		expect(await expectTrailIntact(c.id)).toEqual(['fund', 'award', 'capture', 'deliver', 'attest', 'dispute', 'resolve_fail', 'void', 'refund', 'payout']);
	});

	it('the worker disputes a fail and loses: void only, the accepted milestone is not clawed back', async () => {
		const { job } = await postAndFund({ disputeWindowSeconds: 3600 });
		await jobs.acceptMilestone({ userId: POSTER_USER, jobId: job.id, index: 0, operator: sim.operator });
		await jobs.deliverJob({ userId: WORKER_USER, jobId: job.id, deliverable: 'something' });
		await jobs.attestJob({ userId: POSTER_USER, jobId: job.id, input: { verdict: 'fail', reasonCode: 'off_spec' } });
		await expect(jobs.disputeJob({ userId: POSTER_USER, jobId: job.id, reason: 'the hirer cannot dispute a fail' })).rejects.toMatchObject({ code: 'not_losing_side' });
		h.verify = { pass: false, reason: 'still off spec', verifier: 'llm' };
		await jobs.disputeJob({ userId: WORKER_USER, jobId: job.id, reason: 'The deliverable matches every line of the spec.' });
		await sweepTwice();
		expect(kinds()).toEqual(['authorize', 'capture', 'void']);
	});

	it('the platform checker evaluates on delivery and the release pays everything', async () => {
		const { job, c } = await postAndFund({ evaluator: 'platform' });
		const after = await jobs.deliverJob({ userId: WORKER_USER, jobId: job.id, deliverable: 'rigged.glb' });
		expect(after.state).toBe('attested');
		await sweepTwice();
		expect(amounts('capture')).toEqual([1_000_000n, 2_000_000n]);
		expect((await getCase(c.id)).state).toBe('released');
	});

	it('no delivery by the deadline: the whole budget is voided back', async () => {
		const { job, c } = await postAndFund({ deadline: new Date(Date.now() + 3_600_000).toISOString() });
		const later = new Date(Date.now() + 2 * 3_600_000);
		await jobs.advanceBaseCase(c.id, { operator: sim.operator, now: later });
		await jobs.advanceBaseCase(c.id, { operator: sim.operator, now: later });
		expect(kinds()).toEqual(['authorize', 'void']);
		expect(amounts('void')).toEqual([3_000_000n]);
		const done = await getCase(c.id);
		expect([done.state, done.outcome]).toEqual(['refunded', 'deadline']);
		expect(job.id).toBe(done.bounty_id);
	});

	it('a capture that landed but was never recorded is reconciled, not sent again', async () => {
		const { job, c, pi } = await postAndFund();
		await sim.op.capture(pi, 1_000_000n); // the tx confirmed, then the process died before the write
		const r = await jobs.acceptMilestone({ userId: POSTER_USER, jobId: job.id, index: 0, operator: sim.operator });
		expect(r.sent).toHaveLength(0);
		expect(amounts('capture')).toEqual([1_000_000n]);
		const rec = (await getCase(c.id)).capture_txs[0];
		expect(rec).toMatchObject({ milestone: 0, amount_units: '1000000', reconciled: true, tx: null });
	});

	it('a moderator refund after a payout returns the captured milestone too', async () => {
		const { job, c } = await postAndFund();
		await jobs.acceptMilestone({ userId: POSTER_USER, jobId: job.id, index: 0, operator: sim.operator });
		await jobs.overrideJob({ adminId: STRANGER, jobId: job.id, action: 'refund', reason: 'fraudulent delivery' });
		await sweepTwice();
		expect(kinds()).toEqual(['authorize', 'capture', 'void', 'refund']);
		expect((await getCase(c.id)).outcome).toBe('moderator_refund');
	});

	it('the Solana sweep never picks up a Base case', async () => {
		const { c } = await postAndFund({ deadline: new Date(Date.now() + 3_600_000).toISOString() });
		await h.db.query(`update labor_escrow_cases set deadline_at = now() - interval '1 hour' where id = $1`, [c.id]);
		const { dueCaseIds } = await import('../api/_lib/labor-evaluation.js');
		expect(await dueCaseIds(500)).not.toContain(c.id);
		expect(await jobs.dueBaseCaseIds(500)).toContain(c.id);
	});
});
