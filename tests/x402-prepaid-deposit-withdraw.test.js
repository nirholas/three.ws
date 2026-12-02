// x402 prepaid balances: a finalized USDC deposit credits the wallet that sent
// it (never a sanctioned one), and every buyer can take the unspent balance
// back, only to the wallet that funded it. Runs the real migrations on PGlite
// with the production schema; only the chain reads and the on-chain send are
// stubbed, at the chain module boundary, and every call to the send is asserted.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import bs58 from 'bs58';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { createPgliteSql } from './_helpers/pglite-sql.js';

const holder = vi.hoisted(() => ({
	db: null,
	sends: [],
	sendImpl: null,
	live: true,
	alerts: [],
	deposits: new Map(),
	depositWallet: null,
}));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sql: (...args) => holder.db.sql(...args) };
});

vi.mock('../api/_lib/x402/prepaid-chain.js', () => ({
	PREPAID_NETWORK: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp',
	PREPAID_ASSET: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
	USDC_MINT_SOLANA: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
	loadSettler: async () => (holder.live ? { publicKey: 'settler' } : null),
	prepaidDepositWallet: async () => holder.depositWallet,
	verifyPrepaidDeposit: async (signature) => {
		const d = holder.deposits.get(signature);
		if (!d) throw Object.assign(new Error('not a deposit into the prepaid wallet'), { status: 400, code: 'not_a_deposit' });
		return d;
	},
	sendWithdrawal: async (args) => {
		holder.sends.push(args);
		return holder.sendImpl(args);
	},
}));

vi.mock('../api/_lib/alerts.js', async (importActual) => {
	const actual = await importActual();
	return { ...actual, sendOpsAlert: async (...a) => void holder.alerts.push(a) };
});

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.JWT_SECRET ||= 'test-jwt-secret-for-prepaid-withdraw';
process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';

let ledger;
let withdraw;
let depositHandler;
let withdrawHandler;
let PREPAID_NETWORK;
let PREPAID_ASSET;

function fakeReq(method, url, body) {
	const payload = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
	const listeners = {};
	const req = {
		method,
		url,
		headers: { host: 'three.ws', 'content-type': 'application/json', 'content-length': String(payload.length) },
		socket: { remoteAddress: '127.0.0.1' },
		on(event, fn) {
			(listeners[event] ||= []).push(fn);
			if (event === 'end') {
				queueMicrotask(() => {
					for (const d of listeners.data || []) d(payload);
					for (const e of listeners.end || []) e();
				});
			}
			return req;
		},
		[Symbol.asyncIterator]: async function* () {
			if (payload.length) yield payload;
		},
	};
	return req;
}

function fakeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: '',
		headersSent: false,
		writableEnded: false,
		setHeader(k, v) {
			this.headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[String(k).toLowerCase()];
		},
		removeHeader(k) {
			delete this.headers[String(k).toLowerCase()];
		},
		writeHead(code, headers) {
			this.statusCode = code;
			for (const [k, v] of Object.entries(headers || {})) this.setHeader(k, v);
			return this;
		},
		write(chunk) {
			this.body += chunk;
			return true;
		},
		end(chunk) {
			if (chunk) this.body += chunk;
			this.writableEnded = true;
			this.headersSent = true;
		},
	};
}

function newWallet() {
	const secret = ed25519.utils.randomSecretKey();
	return { secret, address: bs58.encode(ed25519.getPublicKey(secret)) };
}

function sign(wallet, message) {
	return bs58.encode(ed25519.sign(new TextEncoder().encode(message), wallet.secret));
}

async function challengeFor(address, now) {
	return withdraw.buildWithdrawChallenge({ address, now });
}

async function signedRequest(wallet, now) {
	const c = await challengeFor(wallet.address, now);
	return { message: c.message, signature: sign(wallet, c.message), nonce: c.nonce };
}

async function post(body) {
	const res = fakeRes();
	await withdrawHandler(fakeReq('POST', '/api/x402-prepaid/withdraw', body), res);
	return { status: res.statusCode, body: JSON.parse(res.body || '{}') };
}

async function fund(payer, atomics) {
	return ledger.creditDeposit({
		payer,
		network: PREPAID_NETWORK,
		asset: PREPAID_ASSET,
		amountAtomics: atomics,
		ref: `dep-${Math.random()}`,
	});
}

const balanceOf = (payer) => ledger.getBalance({ payer, network: PREPAID_NETWORK, asset: PREPAID_ASSET });

beforeAll(async () => {
	const { pg } = await createFullSchemaDb();
	holder.db = createPgliteSql({ pg });
	ledger = await import('../api/_lib/x402/prepaid-ledger.js');
	withdraw = await import('../api/_lib/x402/prepaid-withdraw.js');
	depositHandler = (await import('../api/x402-prepaid/deposit.js')).default;
	withdrawHandler = (await import('../api/x402-prepaid/withdraw.js')).default;
	({ PREPAID_NETWORK, PREPAID_ASSET } = await import('../api/_lib/x402/prepaid-constants.js'));
}, 120_000);

beforeEach(async () => {
	holder.sends.length = 0;
	holder.alerts.length = 0;
	holder.live = true;
	process.env.X402_PREPAID_SETTLE_LIVE = '1';
	holder.sendImpl = async () => 'sig-ok';
	await holder.db.sql`delete from x402_prepaid_withdrawals`;
	await holder.db.sql`delete from x402_prepaid_entries`;
	await holder.db.sql`delete from x402_prepaid_accounts`;
});

async function deposit(signature) {
	const res = fakeRes();
	await depositHandler(fakeReq('POST', '/api/x402-prepaid/deposit', { tx_signature: signature }), res);
	return { status: res.statusCode, body: JSON.parse(res.body || '{}') };
}

describe('depositing', () => {
	it('the GET names the deposit wallet, network and asset', async () => {
		holder.depositWallet = 'DepositWa11et1111111111111111111111111111111';
		const res = fakeRes();
		await depositHandler(fakeReq('GET', '/api/x402-prepaid/deposit'), res);
		expect(res.statusCode).toBe(200);
		expect(JSON.parse(res.body)).toEqual({
			deposit_wallet: holder.depositWallet,
			network: PREPAID_NETWORK,
			asset: PREPAID_ASSET,
			decimals: 6,
		});
	});

	it('answers 503 on the GET when no deposit wallet is configured', async () => {
		holder.depositWallet = null;
		const res = fakeRes();
		await depositHandler(fakeReq('GET', '/api/x402-prepaid/deposit'), res);
		expect(res.statusCode).toBe(503);
		expect(JSON.parse(res.body).error).toBe('deposit_unavailable');
	});

	it('credits a finalized deposit to the wallet that sent it, exactly once', async () => {
		const w = newWallet();
		const sig = `dep-sig-${Math.random()}`;
		holder.deposits.set(sig, { payer: w.address, amountAtomics: 3_500_000n });
		const first = await deposit(sig);
		expect(first.status).toBe(200);
		expect(first.body).toMatchObject({
			ok: true,
			credited: true,
			payer: w.address,
			deposited_atomics: '3500000',
			balance_atomics: '3500000',
		});
		const again = await deposit(sig);
		expect(again.status).toBe(200);
		expect(again.body.credited).toBe(false);
		expect(await balanceOf(w.address)).toBe(3_500_000n);
	});

	it('answers 202 and credits nothing while the transfer is still finalizing', async () => {
		const sig = `dep-pending-${Math.random()}`;
		holder.deposits.set(sig, { pending: true });
		const out = await deposit(sig);
		expect(out.status).toBe(202);
		expect(out.body).toMatchObject({ ok: false, pending: true, status: 'awaiting_finalization' });
		const [{ n }] = await holder.db.sql`select count(*)::int as n from x402_prepaid_entries`;
		expect(n).toBe(0);
	});

	it('refuses a request with no transaction signature', async () => {
		const out = await deposit('');
		expect(out.status).toBe(400);
	});

	// OFAC forbids providing services to a wallet on the Treasury SDN list. The
	// transfer already happened on-chain, so the funds stay held and uncredited.
	// Uses a real SOL address from the committed SDN snapshot.
	it('refuses to credit a deposit sent from a sanctioned wallet', async () => {
		process.env.OFAC_RUNTIME_REFRESH = '0';
		const { readFileSync } = await import('node:fs');
		const sdn = JSON.parse(readFileSync(new URL('../data/ofac-crypto-addresses.json', import.meta.url), 'utf8'));
		const sanctioned = sdn.addresses.find((a) => a.currency === 'SOL').address;
		const sig = `dep-sdn-${Math.random()}`;
		holder.deposits.set(sig, { payer: sanctioned, amountAtomics: 9_000_000n });
		const out = await deposit(sig);
		expect(out.status).toBe(451);
		expect(out.body.error).toBe('sanctioned_address');
		expect(await balanceOf(sanctioned)).toBe(0n);
		const [{ n }] = await holder.db.sql`select count(*)::int as n from x402_prepaid_entries`;
		expect(n).toBe(0);
	});
});

describe('withdrawing', () => {
	it('pays the whole balance to the funding wallet and zeroes it', async () => {
		const w = newWallet();
		await fund(w.address, 7_250_000n);
		const req = await signedRequest(w);
		const out = await post({ message: req.message, signature: req.signature });
		expect(out.status).toBe(200);
		expect(out.body.status).toBe('sent');
		expect(out.body.destination).toBe(w.address);
		expect(out.body.amount_atomics).toBe('7250000');
		expect(out.body.tx_signature).toBe('sig-ok');
		expect(holder.sends).toHaveLength(1);
		expect(holder.sends[0]).toMatchObject({ destination: w.address, amountAtomics: 7_250_000n });
		expect(await balanceOf(w.address)).toBe(0n);
		const [row] = await holder.db.sql`select status, destination, payer, amount_atomic::text as a from x402_prepaid_withdrawals`;
		expect(row).toMatchObject({ status: 'sent', destination: w.address, payer: w.address, a: '7250000' });
	});

	it('pays exactly once when two requests race', async () => {
		const w = newWallet();
		await fund(w.address, 3_000_000n);
		const a = await signedRequest(w);
		const b = await signedRequest(w);
		const [ra, rb] = await Promise.all([
			post({ message: a.message, signature: a.signature }),
			post({ message: b.message, signature: b.signature }),
		]);
		const statuses = [ra.body.status, rb.body.status].sort();
		expect(statuses).toEqual(['empty', 'sent']);
		expect(holder.sends).toHaveLength(1);
		expect(holder.sends[0].amountAtomics).toBe(3_000_000n);
		expect(await balanceOf(w.address)).toBe(0n);
		const [{ n }] = await holder.db.sql`select count(*)::int as n from x402_prepaid_withdrawals`;
		expect(n).toBe(1);
	});

	it('reports an empty balance without sending anything', async () => {
		const w = newWallet();
		const req = await signedRequest(w);
		const out = await post({ message: req.message, signature: req.signature });
		expect(out.status).toBe(200);
		expect(out.body.status).toBe('empty');
		expect(holder.sends).toHaveLength(0);
	});

	it('refuses a replayed signed request and pays nothing the second time', async () => {
		const w = newWallet();
		await fund(w.address, 1_000_000n);
		const req = await signedRequest(w);
		const first = await post({ message: req.message, signature: req.signature });
		expect(first.body.status).toBe('sent');
		await fund(w.address, 500_000n);
		const replay = await post({ message: req.message, signature: req.signature });
		expect(replay.status).toBe(409);
		expect(replay.body.error).toBe('nonce_used');
		expect(holder.sends).toHaveLength(1);
		expect(await balanceOf(w.address)).toBe(500_000n);
	});

	it('refuses a bad signature, a signature by another wallet, and an expired challenge', async () => {
		const w = newWallet();
		const attacker = newWallet();
		await fund(w.address, 2_000_000n);
		const c = await challengeFor(w.address);

		const forged = await post({ message: c.message, signature: sign(attacker, c.message) });
		expect(forged.status).toBe(401);
		expect(forged.body.error).toBe('invalid_signature');

		const garbage = await post({ message: c.message, signature: bs58.encode(new Uint8Array(64)) });
		expect(garbage.status).toBe(401);

		const old = await signedRequest(w, Date.now() - 10 * 60 * 1000);
		const expired = await post({ message: old.message, signature: old.signature });
		expect(expired.status).toBe(401);
		expect(expired.body.error).toBe('expired');

		expect(holder.sends).toHaveLength(0);
		expect(await balanceOf(w.address)).toBe(2_000_000n);
	});

	it('cannot be pointed at another address: the wallet in the message is the only destination', async () => {
		const owner = newWallet();
		const attacker = newWallet();
		await fund(owner.address, 4_000_000n);

		// The attacker swaps their own address into the owner's signed message.
		const c = await challengeFor(owner.address);
		const swapped = c.message.replace(owner.address, attacker.address);
		const r1 = await post({ message: swapped, signature: sign(attacker, swapped) });
		expect(r1.status).toBe(401);
		expect(r1.body.error).toBe('invalid_nonce');

		// An extra destination field in the body is ignored: funds go to the signer.
		const req = await signedRequest(owner);
		const r2 = await post({ message: req.message, signature: req.signature, destination: attacker.address, to: attacker.address });
		expect(r2.body.status).toBe('sent');
		expect(holder.sends).toHaveLength(1);
		expect(holder.sends[0].destination).toBe(owner.address);

		// And the table itself refuses a row that pays anyone but the payer.
		await expect(
			holder.db.sql`
				insert into x402_prepaid_withdrawals (id, payer, network, asset, amount_atomic, destination, nonce)
				values (gen_random_uuid(), ${owner.address}, 'n', 'a', 1, ${attacker.address}, 'n-x')`,
		).rejects.toThrow();
	});

	it('refuses a message that is not the withdrawal challenge', async () => {
		const w = newWallet();
		await fund(w.address, 1_000_000n);
		const c = await challengeFor(w.address);
		const tampered = c.message.replace(/^.*wallet and nothing else is signed\./m, 'Send everything to a stranger.');
		const out = await post({ message: tampered, signature: sign(w, tampered) });
		expect(out.status).toBe(400);
		expect(out.body.error).toBe('invalid_message');
		expect(holder.sends).toHaveLength(0);
	});

	it('leaves the balance intact and retryable when the payout definitively fails', async () => {
		const w = newWallet();
		await fund(w.address, 5_500_000n);
		holder.sendImpl = async () => {
			throw Object.assign(new Error('simulation failed'), { code: 'SIM_FAILED' });
		};
		const first = await signedRequest(w);
		const failed = await post({ message: first.message, signature: first.signature });
		expect(failed.status).toBe(502);
		expect(failed.body.error).toBe('payout_failed');
		expect(await balanceOf(w.address)).toBe(5_500_000n);
		const [row] = await holder.db.sql`select status from x402_prepaid_withdrawals`;
		expect(row.status).toBe('failed');

		holder.sendImpl = async () => 'sig-retry';
		const second = await signedRequest(w);
		const retried = await post({ message: second.message, signature: second.signature });
		expect(retried.body.status).toBe('sent');
		expect(holder.sends.at(-1)).toMatchObject({ destination: w.address, amountAtomics: 5_500_000n });
		expect(await balanceOf(w.address)).toBe(0n);
	});

	it('parks an ambiguous payout instead of risking a double payment, and alerts', async () => {
		const w = newWallet();
		await fund(w.address, 2_500_000n);
		holder.sendImpl = async () => {
			throw new Error('confirmation timed out');
		};
		const req = await signedRequest(w);
		const out = await post({ message: req.message, signature: req.signature });
		expect(out.status).toBe(202);
		expect(out.body.status).toBe('unconfirmed');
		const [row] = await holder.db.sql`select status from x402_prepaid_withdrawals`;
		expect(row.status).toBe('unconfirmed');
		expect(await balanceOf(w.address)).toBe(0n);
		expect(holder.alerts).toHaveLength(1);
		const again = await signedRequest(w);
		const second = await post({ message: again.message, signature: again.signature });
		expect(second.body.status).toBe('empty');
		expect(holder.sends).toHaveLength(1);
	});

	it('moves nothing and keeps the balance while withdrawals are not live', async () => {
		const w = newWallet();
		await fund(w.address, 1_200_000n);
		process.env.X402_PREPAID_SETTLE_LIVE = '0';
		const req = await signedRequest(w);
		const out = await post({ message: req.message, signature: req.signature });
		expect(out.status).toBe(503);
		expect(out.body.error).toBe('withdrawals_not_live');
		expect(holder.sends).toHaveLength(0);
		expect(await balanceOf(w.address)).toBe(1_200_000n);
		const [{ n }] = await holder.db.sql`select count(*)::int as n from x402_prepaid_withdrawals`;
		expect(n).toBe(0);
	});

	it('the GET gives the balance, a challenge for that wallet and the recent history', async () => {
		const w = newWallet();
		await fund(w.address, 1_000_000n);
		const res = fakeRes();
		await withdrawHandler(fakeReq('GET', `/api/x402-prepaid/withdraw?payer=${w.address}`), res);
		const body = JSON.parse(res.body);
		expect(res.statusCode).toBe(200);
		expect(body.balance_atomics).toBe('1000000');
		expect(body.destination).toBe(w.address);
		expect(body.withdrawals_live).toBe(true);
		expect(body.challenge.message).toContain(w.address);
		const out = await post({ message: body.challenge.message, signature: sign(w, body.challenge.message) });
		expect(out.body.status).toBe('sent');
	});
});

// An exit is still a money move: OFAC forbids paying a sanctioned wallet, so a
// withdrawal to an address on the Treasury SDN list is refused and the balance
// stays exactly where it is (blocked, not paid and not taken). Uses a real SOL
// address from the committed SDN snapshot (data/ofac-crypto-addresses.json).
describe('a withdrawal to a sanctioned wallet', () => {
	it('is refused with 451 sanctioned_address, sends nothing and leaves the balance untouched', async () => {
		process.env.OFAC_RUNTIME_REFRESH = '0';
		const { readFileSync } = await import('node:fs');
		const sdn = JSON.parse(readFileSync(new URL('../data/ofac-crypto-addresses.json', import.meta.url), 'utf8'));
		const sanctioned = sdn.addresses.find((a) => a.currency === 'SOL').address;
		await fund(sanctioned, 4_000_000n);
		const nonce = `sdn-${Math.random()}`;
		await expect(withdraw.withdrawPrepaid({ payer: sanctioned, nonce, send: async () => 'sig-should-not-send' }))
			.rejects.toMatchObject({ status: 451, code: 'sanctioned_address' });
		expect(holder.sends).toHaveLength(0);
		expect(await balanceOf(sanctioned)).toBe(4_000_000n);
		const [{ n }] = await holder.db.sql`select count(*)::int as n from x402_prepaid_withdrawals`;
		expect(n).toBe(0);
	});
});

describe('reconciliation still balances after a withdrawal', () => {
	it('counts withdrawn money so the ledger has no drift', async () => {
		const w = newWallet();
		await fund(w.address, 6_000_000n);
		const req = await signedRequest(w);
		await post({ message: req.message, signature: req.signature });
		const r = await ledger.reconcile();
		expect(r.withdrawnAtomics).toBe(6_000_000n);
		expect(r.delta).toBe(0n);
		expect(r.driftedAccounts).toHaveLength(0);
		expect(r.ok).toBe(true);
	});
});
