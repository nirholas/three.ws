// @vitest-environment jsdom
//
// The purchase half of SkillPaymentModal and PaymentChip: which token and amount
// the buyer reads before paying, and which wallet call carries the transfer. The
// API, the chain connection and the wallets are all fakes.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Keypair, PublicKey, SendTransactionError } from '@solana/web3.js';
import { MintLayout, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';

// jsdom brings its own Uint8Array, which Node's Buffer is not an instance of and
// the Solana SDK checks for. Put Node's back before the SDK loads.
vi.hoisted(() => {
	globalThis.Uint8Array = Object.getPrototypeOf(Buffer);
});

vi.mock('../src/api.js', () => ({ apiFetch: vi.fn() }));
vi.mock('../src/shared/risk-ack.js', () => ({ ensureRiskAck: vi.fn(async () => true) }));

import { apiFetch } from '../src/api.js';
import { ensureRiskAck } from '../src/shared/risk-ack.js';
import { SkillPaymentModal, PaymentChip } from '../src/payment-modal.js';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const THREE = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const SOL = 'So11111111111111111111111111111111111111112';
const OTHER = Keypair.generate().publicKey.toBase58();
const otherLabel = `${OTHER.slice(0, 4)}…${OTHER.slice(-4)}`;

const buyer = Keypair.generate();
const recipient = Keypair.generate().publicKey.toBase58();
const reference = Keypair.generate().publicKey.toBase58();

function mintData(decimals) {
	const data = Buffer.alloc(MintLayout.span);
	MintLayout.encode(
		{
			mintAuthorityOption: 0,
			mintAuthority: PublicKey.default,
			supply: 1n,
			decimals,
			isInitialized: true,
			freezeAuthorityOption: 0,
			freezeAuthority: PublicKey.default,
		},
		data,
	);
	return data;
}

const MINTS = {
	[USDC]: { owner: TOKEN_PROGRAM_ID, data: mintData(6) },
	[THREE]: { owner: TOKEN_2022_PROGRAM_ID, data: mintData(6) },
	[SOL]: { owner: TOKEN_PROGRAM_ID, data: mintData(9) },
	[OTHER]: { owner: TOKEN_2022_PROGRAM_ID, data: mintData(9) },
};

const fakeConnection = () => ({
	getAccountInfo: vi.fn(async (key) => MINTS[key.toBase58()] || null),
	getLatestBlockhash: vi.fn(async () => ({
		blockhash: Keypair.generate().publicKey.toBase58(),
		lastValidBlockHeight: 100,
	})),
	sendRawTransaction: vi.fn(async () => 'raw-signature'),
	confirmTransaction: vi.fn(async () => ({ value: { err: null } })),
});

const account = { isConnected: true, publicKey: buyer.publicKey, connect: async () => {} };
const sign = async (tx) => {
	tx.sign(buyer);
	return tx;
};

// What the purchase endpoint quotes, and how often it was asked.
function serveQuote(quote) {
	apiFetch.mockImplementation(async (url) => ({
		ok: true,
		status: 200,
		json: async () =>
			url.endsWith('/confirm')
				? { data: { status: 'confirmed' } }
				: { data: { recipient, reference, ...quote } },
	}));
}

// One driver per surface, so every case below runs against both.
const surfaces = {
	SkillPaymentModal: (connection) => {
		const modal = new SkillPaymentModal(document.body, 'agent-1');
		modal._connection = connection;
		return {
			open: (payload) => modal.show(payload),
			price: () => document.querySelector('.skill-pay-price strong').textContent,
			status: () => document.querySelector('.skill-pay-status').textContent,
			button: () => document.querySelector('.skill-pay-confirm'),
			addFunds: () => document.querySelector('.skill-pay-add-funds'),
		};
	},
	PaymentChip: (connection) => {
		const chip = new PaymentChip('agent-1');
		chip._connection = connection;
		return {
			open: (payload) => chip.show(document.body, payload),
			price: () => document.querySelector('.pay-chip-price').textContent,
			status: () => document.querySelector('.pay-chip-status').textContent,
			button: () => document.querySelector('.pay-chip-btn-pay'),
			addFunds: () => document.querySelector('.pay-chip-add-funds'),
		};
	},
};

const priced = (amount, currency_mint) => ({
	skill: 'translate-text',
	price: { amount, currency_mint, chain: 'solana' },
});

describe.each(Object.keys(surfaces))('%s', (name) => {
	let connection;
	let ui;

	beforeEach(() => {
		document.body.innerHTML = '';
		apiFetch.mockReset();
		ensureRiskAck.mockClear();
		vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })));
		window.solana = { ...account, signTransaction: vi.fn(sign) };
		connection = fakeConnection();
		ui = surfaces[name](connection);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		delete window.solana;
	});

	describe('price', () => {
		it.each([
			['USDC', USDC, '10000', '0.01 USDC'],
			['a sub-cent USDC price', USDC, '1500', '0.0015 USDC'],
			['$THREE', THREE, '25000000000', '25000.00 THREE'],
			['SOL', SOL, '50000000', '0.05 SOL'],
		])('names the token and scales the amount for %s', async (_label, mint, amount, text) => {
			ui.open(priced(amount, mint));
			await vi.waitFor(() => expect(ui.price()).toContain(text));
			if (mint !== USDC) expect(ui.price()).not.toContain('USDC');
		});

		it('gives no dollar value for a token it has no rate for', async () => {
			ui.open(priced('25000000000', THREE));
			await vi.waitFor(() => expect(ui.price()).toContain('THREE'));
			expect(ui.price()).not.toContain('$');
		});

		it('reads the decimals of an unlisted mint from the chain', async () => {
			ui.open(priced('2500000000', OTHER));
			await vi.waitFor(() => expect(ui.price()).toContain(`2.50 ${otherLabel}`));
		});

		it('shows no amount when the mint cannot be read', async () => {
			const missing = Keypair.generate().publicKey.toBase58();
			ui.open(priced('2500000000', missing));
			await vi.waitFor(() => expect(ui.price()).toContain('Shown at checkout'));
			expect(ui.price()).not.toContain('USDC');
		});

		it('shows no amount when the caller has no price', async () => {
			ui.open({ skill: 'translate-text' });
			await vi.waitFor(() => expect(ui.price()).toContain('Shown at checkout'));
		});
	});

	describe('payment', () => {
		const pay = async (quote, shown = quote) => {
			serveQuote(quote);
			const result = ui.open(priced(shown.amount, shown.currency_mint));
			await vi.waitFor(() => expect(ui.price()).toMatch(/\d/));
			ui.button().click();
			return result;
		};
		const usdcQuote = { amount: '10000', currency_mint: USDC };

		it('pays with a provider that only signs, sending through our connection', async () => {
			await expect(pay(usdcQuote)).resolves.toBe(true);
			expect(window.solana.signTransaction).toHaveBeenCalledTimes(1);
			expect(connection.sendRawTransaction).toHaveBeenCalledTimes(1);
			expect(connection.confirmTransaction.mock.calls[0][0].signature).toBe('raw-signature');
		});

		it('pays with a provider that only signs and sends in one call', async () => {
			const signAndSendTransaction = vi.fn(async () => ({ signature: 'phantom-signature' }));
			window.solana = { ...account, signAndSendTransaction };
			await expect(pay(usdcQuote)).resolves.toBe(true);
			expect(signAndSendTransaction).toHaveBeenCalledTimes(1);
			expect(connection.confirmTransaction.mock.calls[0][0].signature).toBe('phantom-signature');
		});

		it('pays with a wallet-adapter provider', async () => {
			const sendTransaction = vi.fn(async () => 'adapter-signature');
			window.solana = { ...account, sendTransaction, signTransaction: vi.fn(sign) };
			await expect(pay(usdcQuote)).resolves.toBe(true);
			expect(sendTransaction).toHaveBeenCalledWith(expect.anything(), connection);
			expect(window.solana.signTransaction).not.toHaveBeenCalled();
			expect(connection.confirmTransaction.mock.calls[0][0].signature).toBe('adapter-signature');
		});

		it('asks for the real-funds agreement before it starts a purchase', async () => {
			let answer;
			ensureRiskAck.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
			const result = pay(usdcQuote);
			await vi.waitFor(() => expect(ensureRiskAck).toHaveBeenCalledWith({ context: 'skill-purchase' }));
			expect(apiFetch).not.toHaveBeenCalled();

			answer(true);
			await expect(result).resolves.toBe(true);
			expect(window.solana.signTransaction).toHaveBeenCalledTimes(1);
		});

		it('starts nothing when the agreement is declined, and can be tried again', async () => {
			ensureRiskAck.mockResolvedValueOnce(false);
			const result = pay(usdcQuote);
			await vi.waitFor(() => expect(ensureRiskAck).toHaveBeenCalledTimes(1));
			await vi.waitFor(() => expect(ui.button().disabled).toBe(false));
			expect(apiFetch).not.toHaveBeenCalled();
			expect(window.solana.signTransaction).not.toHaveBeenCalled();

			ui.button().click();
			await expect(result).resolves.toBe(true);
			expect(window.solana.signTransaction).toHaveBeenCalledTimes(1);
		});

		it('pays once when the button is clicked again while the agreement is open', async () => {
			let answer;
			ensureRiskAck.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
			const result = pay(usdcQuote);
			await vi.waitFor(() => expect(ensureRiskAck).toHaveBeenCalled());
			ui.button().click();
			answer(true);
			await expect(result).resolves.toBe(true);
			expect(ensureRiskAck).toHaveBeenCalledTimes(1);
			expect(window.solana.signTransaction).toHaveBeenCalledTimes(1);
		});

		it('names the paid token in the receipt', async () => {
			const result = pay({ amount: '25000000000', currency_mint: THREE });
			await vi.waitFor(() => expect(ui.status()).toContain('Paid 25000.00 THREE'));
			await expect(result).resolves.toBe(true);
		});

		it('names the token that is short, and offers the USDC top-up only for USDC', async () => {
			connection.sendRawTransaction.mockRejectedValue(
				new SendTransactionError({
					action: 'simulate',
					signature: '',
					transactionMessage: 'insufficient funds',
				}),
			);
			pay({ amount: '25000000000', currency_mint: THREE });
			await vi.waitFor(() => expect(ui.status()).toContain('Not enough THREE. Need 25000.00 THREE.'));
			expect(ui.addFunds()).toBeNull();
			expect(ui.button().disabled).toBe(false);
		});

		it('does not offer a second payment when a signed transfer may have gone out', async () => {
			connection.sendRawTransaction.mockRejectedValue(new TypeError('Failed to fetch'));
			pay(usdcQuote);
			await vi.waitFor(() => expect(ui.status()).toContain('Don\'t pay again'));
			expect(ui.button().disabled).toBe(true);
		});

		it.each([
			['token', { amount: '10000', currency_mint: THREE }, '0.01 THREE'],
			['amount', { amount: '90000', currency_mint: USDC }, '0.09 USDC'],
		])('asks again when the quoted %s is not the one on screen', async (_label, quote, text) => {
			const result = pay(quote, usdcQuote);
			await vi.waitFor(() => expect(ui.status()).toContain(text));
			expect(ui.price()).toContain(text);
			expect(window.solana.signTransaction).not.toHaveBeenCalled();

			ui.button().click();
			await expect(result).resolves.toBe(true);
			expect(window.solana.signTransaction).toHaveBeenCalledTimes(1);
		});
	});
});
