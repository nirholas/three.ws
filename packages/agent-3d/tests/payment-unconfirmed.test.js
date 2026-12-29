// @vitest-environment jsdom
/**
 * An agent payment that was sent but not settled: what payAgent reports, and how
 * the skill payment dialog keeps the visitor from paying a second time.
 *
 * The chain connection, wallet and server are fakes; nothing leaves the test.
 */

import { SendTransactionError } from '@solana/web3.js';
import { encodeBase58 } from 'ethers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const chain = vi.hoisted(() => ({ statuses: null, blockhashValid: true, sent: 0, sendError: null, sendStalls: false }));

vi.mock('@solana/web3.js', async (original) => ({
	...(await original()),
	Connection: class {
		async sendRawTransaction() {
			chain.sent += 1;
			if (chain.sendStalls) return STALLED();
			if (chain.sendError) throw chain.sendError;
			return `sig${chain.sent}`;
		}
		async getSignatureStatuses() {
			return chain.statuses();
		}
		async isBlockhashValid() {
			return chain.blockhashValid === STALLED ? STALLED() : { value: chain.blockhashValid };
		}
	},
	VersionedTransaction: { deserialize: () => ({}) },
}));

vi.mock('../src/onchain/adapters/index.js', async (original) => ({
	...(await original()),
	getAdapter: () => ({ isAvailable: () => true, connect: async () => ({ address: 'payer' }) }),
}));

const { PumpfunPaymentsAdapter } = await import('../src/onchain/payments/pumpfun-payments.js');
const { checkTransaction } = await import('../src/shared/solana-tx-status.js');
const { Skill } = await import('../src/skills/index.js');
// Loaded on demand by the skill. Load it here so that no test waits for it.
await import('../src/components/payment-gate-modal.jsx');

const NOT_FOUND = async () => ({ value: [null] });
const CONFIRMED = async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] });
// The slot it failed in can still be dropped.
const FAILED_SO_FAR = async () => ({ value: [{ err: { Custom: 1 }, confirmationStatus: 'processed' }] });
const STALLED = () => new Promise(() => {});
const FAILED = async () => ({ value: [{ err: { Custom: 1 }, confirmationStatus: 'confirmed' }] });

// What the signed transaction itself says its signature is.
const SIGNATURE = new Uint8Array(64).fill(7);
const OWN_SIG = encodeBase58(SIGNATURE);
const refusal = (transactionMessage) =>
	new SendTransactionError({ action: 'simulate', signature: '', transactionMessage });
const LOST_REPLIES = [
	['a dropped connection', new TypeError('Failed to fetch')],
	['a proxy timeout', new Error('504 Gateway Timeout: ')],
	['"already processed"', refusal('Transaction simulation failed: This transaction has already been processed')],
];

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
let confirmStatus;
let confirmBody;
let confirmed;

beforeEach(() => {
	vi.useFakeTimers();
	chain.statuses = NOT_FOUND;
	chain.blockhashValid = true;
	chain.sent = 0;
	chain.sendError = null;
	chain.sendStalls = false;
	confirmStatus = 200;
	confirmBody = {};
	confirmed = [];
	window.solana = {
		signTransaction: async () => ({
			message: { recentBlockhash: 'hash' },
			signatures: [SIGNATURE],
			serialize: () => new Uint8Array(1),
		}),
	};
	vi.stubGlobal('fetch', vi.fn(async (url, init) => {
		if (url.includes('/x402/manifest')) {
			return reply({ version: 'x402/0.1', kind: 'agent-skill', amount: '5', currency: 'mint' });
		}
		if (url.endsWith('/pay-prep')) return reply({ intent_id: `intent${chain.sent + 1}`, tx_base64: 'AA==' });
		if (url.endsWith('/pay-confirm')) {
			if (confirmStatus === STALLED) return STALLED();
			if (confirmStatus !== 200) return reply(confirmBody, confirmStatus);
			confirmed.push(JSON.parse(init.body));
			return reply({ status: 'paid' });
		}
		return reply({ agent: { payments: { configured: true } } });
	}));
	HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
	HTMLDialogElement.prototype.close ??= function () { this.open = false; };
});

afterEach(() => {
	document.body.innerHTML = '';
	delete window.solana;
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const pass = (ms = 62_000) => vi.advanceTimersByTimeAsync(ms);

describe('payAgent after the payment was sent', () => {
	const adapter = new PumpfunPaymentsAdapter();
	async function pay() {
		const result = adapter
			.payAgent({ agent: { id: 'a1', payments: { configured: true } }, currencyMint: 'mint', amount: '5' })
			.then((value) => ({ value }), (error) => ({ error }));
		await pass();
		return result;
	}

	it('reports a timeout with the signature and that it may have landed', async () => {
		const { error } = await pay();
		expect(error).toMatchObject({ code: 'TX_TIMEOUT', signature: 'sig1', mayHaveLanded: true });
		expect(error.message).toMatch(/may have gone through/);
	});

	it('keeps polling when a status request fails', async () => {
		let calls = 0;
		chain.statuses = async () => {
			if (++calls === 1) throw new Error('503');
			return CONFIRMED();
		};
		expect((await pay()).value).toMatchObject({ txSignature: 'sig1', intentId: 'intent1' });
	});

	it('keeps polling when a status request gets no answer', async () => {
		let calls = 0;
		chain.statuses = () => (++calls === 1 ? STALLED() : CONFIRMED());
		expect((await pay()).value).toMatchObject({ txSignature: 'sig1', intentId: 'intent1' });
	});

	it('waits for the final result when an error is only processed', async () => {
		let calls = 0;
		chain.statuses = () => (++calls === 1 ? FAILED_SO_FAR() : CONFIRMED());
		expect((await pay()).value).toMatchObject({ txSignature: 'sig1', intentId: 'intent1' });
	});

	it('reports the signature when the server cannot verify a confirmed payment', async () => {
		chain.statuses = CONFIRMED;
		confirmStatus = 500;
		const { error } = await pay();
		expect(error).toMatchObject({ signature: 'sig1', mayHaveLanded: true, status: 500 });
	});

	it.each(['TX_FAILED', 'TX_EXPIRED'])('keeps a confirmed payment when the server answers %s', async (code) => {
		chain.statuses = CONFIRMED;
		confirmStatus = 422;
		confirmBody = { error: code, error_description: 'nope' };
		const { error } = await pay();
		expect(error).toMatchObject({ message: 'nope', signature: 'sig1', mayHaveLanded: true });

		const again = await adapter.checkPayment({ payment: error.payment }).catch((err) => err);
		expect(again).toMatchObject({ signature: 'sig1', mayHaveLanded: true, payment: error.payment });
	});

	it('does not claim a payment that failed on chain may have landed', async () => {
		chain.statuses = FAILED;
		const { error } = await pay();
		expect(error).toMatchObject({ code: 'TX_FAILED', signature: 'sig1' });
		expect(error.mayHaveLanded).toBeFalsy();
	});

	it.each(LOST_REPLIES)('follows the payment by its own signature after %s', async (_name, sendError) => {
		chain.sendError = sendError;
		const { error } = await pay();
		expect(error).toMatchObject({ code: 'TX_TIMEOUT', signature: OWN_SIG, mayHaveLanded: true });
		expect(error.payment.signature).toBe(OWN_SIG);

		chain.statuses = CONFIRMED;
		expect((await pay()).value).toMatchObject({ txSignature: OWN_SIG });
	});

	it('reports a payment the node refused at once, as not sent', async () => {
		chain.sendError = refusal('Transaction simulation failed: Blockhash not found');
		const { error } = await pay();
		expect(error).toBe(chain.sendError);
		expect(error.payment).toBeUndefined();
	});
});

describe('checkTransaction', () => {
	const check = (validAt) =>
		checkTransaction(
			{
				getSignatureStatuses: NOT_FOUND,
				isBlockhashValid: async (_hash, { commitment }) => ({ value: validAt.includes(commitment) }),
			},
			{ signature: 'sig1', blockhash: 'hash' },
		);

	it.each([
		['too new to be finalized', ['confirmed'], 'pending'],
		['expired but not yet at finalized', ['finalized'], 'pending'],
		['expired', [], 'expired'],
	])('with a blockhash %s', async (_name, validAt, result) => {
		expect(await check(validAt)).toBe(result);
	});
});

describe('skill payment dialog', () => {
	const $ = (sel) => document.querySelector(sel);
	const press = async (sel, ms) => {
		$(sel).click();
		await pass(ms);
	};
	let toolId = 0;
	let tool;
	const proofs = [];

	async function open(count = 1) {
		const skill = new Skill({
			uri: 'https://example.test/skill/',
			manifest: { name: 'demo', version: '1' },
			mainThread: true,
			handlers: { [tool]: (_args, ctx) => proofs.push(ctx.paymentProof) },
		});
		skill.invoke(tool, {}, { agentId: 'a1' }).catch(() => {});
		// The dialog is imported on demand, which needs the real clock.
		vi.useRealTimers();
		await vi.waitFor(() => expect(document.querySelectorAll('.pgm-pay')).toHaveLength(count));
		vi.useFakeTimers();
	}

	beforeEach(() => {
		tool = `tool${++toolId}`;
		proofs.length = 0;
	});

	it('checks the sent payment instead of paying again', async () => {
		await open();
		await press('.pgm-pay');
		expect($('.pgm-status').textContent).toMatch(/may have gone through.*sig1/);
		expect($('.pgm-pay').textContent).toBe('Check payment');

		await press('.pgm-pay');
		expect(chain.sent).toBe(1);
		expect($('.pgm-pay').textContent).toBe('Check payment');

		chain.statuses = CONFIRMED;
		await press('.pgm-pay');
		expect(chain.sent).toBe(1);
		expect(confirmed).toMatchObject([{ intent_id: 'intent1', tx_signature: 'sig1' }]);
		expect(proofs).toEqual(['intent1']);
	});

	it.each([
		['status requests stall', () => { chain.statuses = STALLED; chain.blockhashValid = STALLED; }, 'sig1'],
		['the send gets no answer', () => { chain.sendStalls = true; }, OWN_SIG],
		['the server check gets no answer', () => { chain.statuses = CONFIRMED; confirmStatus = STALLED; }, 'sig1'],
		['an error is only processed', () => { chain.statuses = FAILED_SO_FAR; }, 'sig1'],
	])('names the payment and only checks it when %s', async (_name, setUp, signature) => {
		setUp();
		await open();
		for (let i = 0; i < 2; i++) {
			await press('.pgm-pay', 100_000);
			expect($('.pgm-status').textContent).toContain(signature);
			expect($('.pgm-pay').textContent).toBe('Check payment');
			expect($('.pgm-pay').disabled).toBe(false);
			expect($('.pgm-cancel').disabled).toBe(false);
		}

		chain.statuses = CONFIRMED;
		confirmStatus = 200;
		await press('.pgm-pay');
		expect(chain.sent).toBe(1);
		expect(proofs).toEqual(['intent1']);
	});

	it('still checks first when the dialog was cancelled and opened again', async () => {
		await open();
		await press('.pgm-pay');
		await press('.pgm-cancel', 10);
		await open();
		expect($('.pgm-pay').textContent).toBe('Check payment');
		chain.statuses = CONFIRMED;
		await press('.pgm-pay');
		expect(chain.sent).toBe(1);
		expect(proofs).toEqual(['intent1']);
	});

	it('repeats only the server check for a payment that was seen on chain', async () => {
		chain.statuses = CONFIRMED;
		confirmStatus = 500;
		await open();
		await press('.pgm-pay');
		expect($('.pgm-pay').textContent).toBe('Check payment');

		// A node that does not have the transaction.
		chain.statuses = NOT_FOUND;
		chain.blockhashValid = false;
		await press('.pgm-pay');
		expect($('.pgm-pay').textContent).toBe('Check payment');

		confirmStatus = 200;
		await press('.pgm-pay');
		expect(chain.sent).toBe(1);
		expect(proofs).toEqual(['intent1']);
	});

	it('does not offer to pay again when the server rejects a payment that was seen on chain', async () => {
		chain.statuses = CONFIRMED;
		confirmStatus = 422;
		confirmBody = { error: 'TX_FAILED', error_description: 'nope' };
		await open();
		await press('.pgm-pay');
		expect($('.pgm-status').textContent).toMatch(/nope.*sig1/);
		await press('.pgm-pay');
		expect($('.pgm-pay').textContent).toBe('Check payment');
		expect(chain.sent).toBe(1);
	});

	it('checks before paying again when the reply to the send was lost', async () => {
		chain.sendError = new TypeError('Failed to fetch');
		await open();
		await press('.pgm-pay');
		expect($('.pgm-status').textContent).toContain(OWN_SIG);
		chain.statuses = CONFIRMED;
		await press('.pgm-pay');
		expect(chain.sent).toBe(1);
		expect(proofs).toEqual(['intent1']);
	});

	it.each([
		['failed on chain', () => { chain.statuses = FAILED; }],
		['can no longer land', () => { chain.blockhashValid = false; }],
	])('offers to pay again once the payment %s', async (_name, settle) => {
		await open();
		await press('.pgm-pay');
		settle();
		await press('.pgm-pay');
		expect(chain.sent).toBe(1);
		expect($('.pgm-pay').textContent).toBe('Pay');

		chain.statuses = CONFIRMED;
		await press('.pgm-pay');
		expect(chain.sent).toBe(2);
		expect(proofs).toEqual(['intent2']);
	});

	describe('with two dialogs open for the same tool', () => {
		// The dialogs in the order they were opened, each with its own elements.
		async function openTwo() {
			const dialogs = [];
			for (let i = 0; i < 2; i++) {
				await open(i + 1);
				const pay = [...document.querySelectorAll('.pgm-pay')].at(-1);
				const cancel = [...document.querySelectorAll('.pgm-cancel')].at(-1);
				const status = [...document.querySelectorAll('.pgm-status')].at(-1);
				dialogs.push({ pay, cancel, status });
			}
			return dialogs;
		}
		const click = async (button, ms) => {
			button.click();
			await pass(ms);
		};

		it('checks a payment that the other dialog sent', async () => {
			const [a, b] = await openTwo();
			await click(a.pay);
			expect(a.pay.textContent).toBe('Check payment');

			await click(b.pay);
			expect(chain.sent).toBe(1);
			expect(b.pay.textContent).toBe('Check payment');
			expect(b.status.textContent).toMatch(/may have gone through.*sig1/);

			chain.statuses = CONFIRMED;
			await click(b.pay);
			expect(chain.sent).toBe(1);
			expect(proofs).toEqual(['intent1']);
		});

		it('does not pay while the other dialog is paying', async () => {
			const [a, b] = await openTwo();
			await click(a.pay, 5_000);
			await click(b.pay, 5_000);
			expect(chain.sent).toBe(1);
			expect(b.status.textContent).toMatch(/in progress/);

			chain.statuses = CONFIRMED;
			await pass();
			expect(proofs).toEqual(['intent1']);
			await click(b.pay);
			expect(proofs).toEqual(['intent1', 'intent2']);
		});

		it('remembers the payment when the other dialog is declined', async () => {
			const [a, b] = await openTwo();
			await click(a.pay);
			window.solana.signTransaction = async () => {
				throw Object.assign(new Error('declined'), { code: 4001 });
			};
			await click(b.pay, 10);
			await click(a.cancel, 10);
			await click(b.cancel, 10);

			await open();
			expect($('.pgm-pay').textContent).toBe('Check payment');
			await press('.pgm-pay');
			expect(chain.sent).toBe(1);
		});

		it('keeps a newer payment when the other dialog checks the older one', async () => {
			const [a, b] = await openTwo();
			await click(a.pay);
			await click(b.pay);
			chain.blockhashValid = false;
			await click(b.pay);
			expect(b.pay.textContent).toBe('Pay');
			await click(b.pay);
			expect(chain.sent).toBe(2);
			expect(b.status.textContent).toContain('sig2');

			await click(a.pay);
			expect(a.pay.textContent).toBe('Pay');
			await click(a.pay);
			expect(chain.sent).toBe(2);
			expect(a.status.textContent).toContain('sig2');
		});
	});
});
