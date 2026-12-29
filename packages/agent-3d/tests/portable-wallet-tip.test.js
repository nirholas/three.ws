// @vitest-environment jsdom
/**
 * src/shared/portable-wallet.js: what the tip QR asks for, and what happens to
 * the Send button when a sent tip is not confirmed in time.
 *
 * The chain connection and the browser wallet are fakes; nothing leaves the test.
 */

import { SendTransactionError } from '@solana/web3.js';
import { encodeBase58 } from 'ethers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const chain = vi.hoisted(() => {
	// jsdom brings its own Uint8Array, which web3.js does not accept next to Node's Buffer.
	globalThis.Uint8Array = Object.getPrototypeOf(Buffer);
	return { statuses: null, blockhashValid: true, sent: 0, sendError: null, sendStalls: false };
});

vi.mock('../src/erc8004/qr.js', () => ({
	renderQRToSVG: (uri) => `<svg data-uri="${uri.replaceAll('&', '&amp;')}"></svg>`,
}));

vi.mock('@solana/web3.js', async (original) => ({
	...(await original()),
	Connection: class {
		async getLatestBlockhash() {
			return { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 1 };
		}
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
}));

const { mountPortableWallet } = await import('../src/shared/portable-wallet.js');
// Loaded on the first tip. Load it here so that no test waits for it.
await import('../src/shared/agent-tip.js');

const ADDRESS = 'So11111111111111111111111111111111111111112';
const VISITOR = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDC = {
	mainnet: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
	devnet: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
};
const STALLED = () => new Promise(() => {});
// The slot it failed in can still be dropped.
const FAILED_SO_FAR = async () => ({ value: [{ err: { Custom: 1 }, confirmationStatus: 'processed' }] });
const NOT_FOUND = async () => ({ value: [null] });
// What the signed transaction itself says its signature is.
const SIGNATURE = new Uint8Array(64).fill(7);
const CONFIRMED = async () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] });

let wallet;
function mount(opts = {}) {
	wallet = mountPortableWallet(document.body, {
		agentId: 'a1',
		variant: 'card',
		seedCard: { address: ADDRESS, name: 'Ada', openUrl: 'https://three.ws/agents/a1' },
		...opts,
	});
}
const $ = (sel) => wallet.el.querySelector(sel);
const click = (sel) => $(sel).click();
const qrParams = () => new URLSearchParams($('[data-pw-qr-svg] svg').dataset.uri.split('?')[1]);
const caption = () => $('.pw-qr-cap').textContent;
const status = () => $('[data-pw-status]').textContent;

beforeEach(() => {
	chain.statuses = NOT_FOUND;
	chain.blockhashValid = true;
	chain.sent = 0;
	chain.sendError = null;
	chain.sendStalls = false;
	vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));
});

afterEach(() => {
	wallet?.destroy();
	delete window.solana;
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('tip QR', () => {
	it.each(['mainnet', 'devnet'])('asks for USDC by its %s mint', (network) => {
		mount({ network });
		click('[data-pw-tipbtn]');
		click('[data-pw-token="USDC"]');
		click('[data-pw-amt="25"]');
		click('[data-pw-send]');
		expect(qrParams().get('amount')).toBe('25');
		expect(qrParams().get('spl-token')).toBe(USDC[network]);
		expect(caption()).toContain('25 USDC');
	});

	it('names no mint for SOL', () => {
		mount();
		click('[data-pw-qrbtn]');
		expect(qrParams().get('amount')).toBe('0.1');
		expect(qrParams().has('spl-token')).toBe(false);
		expect(caption()).toContain('0.1 SOL');
	});

	it('follows the amount and the token while it is open', () => {
		mount();
		click('[data-pw-send]');
		click('[data-pw-amt="1"]');
		expect(qrParams().get('amount')).toBe('1');
		expect(caption()).toContain('1 SOL');

		click('[data-pw-token="USDC"]');
		expect(qrParams().get('amount')).toBe('5');
		expect(qrParams().get('spl-token')).toBe(USDC.mainnet);
		expect(caption()).toContain('5 USDC');

		click('[data-pw-token="SOL"]');
		expect(qrParams().has('spl-token')).toBe(false);
		expect(caption()).toContain('0.1 SOL');
	});
});

describe('a tip that is not confirmed in time', () => {
	async function sendAndTimeOut() {
		vi.useFakeTimers();
		window.solana = {
			isPhantom: true,
			publicKey: VISITOR,
			connect: async () => ({ publicKey: VISITOR }),
			signTransaction: async () => ({ signature: SIGNATURE, serialize: () => new Uint8Array(1) }),
		};
		mount();
		click('[data-pw-tipbtn]');
		click('[data-pw-send]');
		await vi.waitFor(() => expect(chain.sent).toBe(1));
		await vi.advanceTimersByTimeAsync(62_000);
	}
	async function press(ms = 100) {
		click('[data-pw-send]');
		await vi.advanceTimersByTimeAsync(ms);
	}

	it('says the tip may have landed, links it, and offers a check', async () => {
		await sendAndTimeOut();
		expect(status()).toMatch(/may still land/i);
		expect($('[data-pw-status] a').href).toContain('sig1');
		expect($('[data-pw-send]').textContent).toBe('Check tip');
	});

	it('does not send again while the first tip is open', async () => {
		await sendAndTimeOut();
		await press();
		expect(chain.sent).toBe(1);
		expect($('[data-pw-send]').textContent).toBe('Check tip');
	});

	it('shows the receipt of the first tip when it did land', async () => {
		await sendAndTimeOut();
		click('[data-pw-token="USDC"]');
		chain.statuses = CONFIRMED;
		await press();
		expect(chain.sent).toBe(1);
		expect(status()).toContain('Tipped 0.1 SOL');
		expect($('[data-pw-send]').textContent).toBe('Send tip');
	});

	it('allows a new tip once the first can no longer land', async () => {
		await sendAndTimeOut();
		chain.blockhashValid = false;
		await press();
		expect(chain.sent).toBe(1);
		expect($('[data-pw-send]').textContent).toBe('Send tip');
		chain.statuses = CONFIRMED;
		await press();
		expect(chain.sent).toBe(2);
	});

	it('checks the tip first when the reply to the send was lost', async () => {
		chain.sendError = new TypeError('Failed to fetch');
		await sendAndTimeOut();
		expect($('[data-pw-status] a').href).toContain(encodeBase58(SIGNATURE));
		expect($('[data-pw-send]').textContent).toBe('Check tip');
		chain.statuses = CONFIRMED;
		await press();
		expect(chain.sent).toBe(1);
		expect(status()).toContain('Tipped 0.1 SOL');
	});

	it('offers to send again at once when the node refused the tip', async () => {
		chain.sendError = new SendTransactionError({
			action: 'simulate',
			signature: '',
			transactionMessage: 'Transaction simulation failed: custom program error: 0x1',
		});
		await sendAndTimeOut();
		expect(status()).toMatch(/Insufficient balance/);
		expect($('[data-pw-send]').textContent).toBe('Send tip');
	});

	it('keeps waiting when a status request fails', async () => {
		chain.statuses = async () => {
			throw new Error('503');
		};
		await sendAndTimeOut();
		expect($('[data-pw-send]').textContent).toBe('Check tip');
	});

	it.each([
		['status requests stall', () => { chain.statuses = STALLED; chain.blockhashValid = STALLED; }],
		['the send gets no answer', () => { chain.sendStalls = true; }],
		['an error is only processed', () => { chain.statuses = FAILED_SO_FAR; }],
	])('links the tip and only checks it when %s', async (_name, setUp) => {
		setUp();
		await sendAndTimeOut();
		await vi.advanceTimersByTimeAsync(30_000);
		const signature = chain.sendStalls ? encodeBase58(SIGNATURE) : 'sig1';
		for (let i = 0; i < 2; i++) {
			expect($('[data-pw-status] a').href).toContain(signature);
			expect($('[data-pw-send]').textContent).toBe('Check tip');
			await press(30_000);
		}

		chain.statuses = CONFIRMED;
		await press(30_000);
		expect(chain.sent).toBe(1);
		expect(status()).toContain('Tipped 0.1 SOL');
		expect($('[data-pw-send]').textContent).toBe('Send tip');
	});
});
