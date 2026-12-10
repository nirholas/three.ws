// ATA rent reclaim accounting in the fee audit
// (api/_lib/x402/pipelines/fee-audit.js). Closing a token account returns the
// lamports it actually holds. SIMD-0437 cut the rent-exempt minimum from
// 2,039,280 to 754,475 lamports, so accounts opened after the cut hold far less
// than the pre-cut constant, and booking the constant overstated every reclaim.

import { describe, it, expect, vi } from 'vitest';
import { Keypair, PublicKey } from '@solana/web3.js';

import { checkRentDriftAndAlert, enumerateRingUsdcAccounts, reclaimedRentLamports } from '../api/_lib/x402/pipelines/fee-audit.js';

const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

describe('enumerateRingUsdcAccounts', () => {
	it('carries each account\'s live lamports so a close books what it returned', async () => {
		const kp = Keypair.generate();
		const oldAta = Keypair.generate().publicKey;
		const newAta = Keypair.generate().publicKey;
		const conn = {
			getParsedTokenAccountsByOwner: vi.fn(async () => ({
				value: [
					{ pubkey: oldAta, account: { lamports: 2_039_280, data: { parsed: { info: { tokenAmount: { amount: '0' } } } } } },
					{ pubkey: newAta, account: { lamports: 754_475, data: { parsed: { info: { tokenAmount: { amount: '0' } } } } } },
				],
			})),
		};
		const rows = await enumerateRingUsdcAccounts(conn, MINT, [{ role: 'payer', kp }]);
		expect(rows.map((r) => r.lamports)).toEqual([2_039_280, 754_475]);
		expect(conn.getParsedTokenAccountsByOwner).toHaveBeenCalledWith(kp.publicKey, { mint: new PublicKey(MINT) });
	});
});

describe('reclaimedRentLamports', () => {
	it('books the account\'s own lamports', () => {
		expect(reclaimedRentLamports({ lamports: 754_475 })).toBe(754_475);
	});

	it('books zero, not a guess, when the balance was never read', () => {
		expect(reclaimedRentLamports({})).toBe(0);
	});
});

describe('checkRentDriftAndAlert', () => {
	const connAt = (rate) => ({ getMinimumBalanceForRentExemption: vi.fn(async (space) => (space + 128) * rate) });

	it('stays quiet while live rent matches the pinned post-SIMD-0437 rate', async () => {
		const alert = vi.fn(async () => {});
		const r = await checkRentDriftAndAlert(connAt(2_575), alert);
		expect(r.drifted).toBe(false);
		expect(alert).not.toHaveBeenCalled();
	});

	it('alerts ops when rent rises above the pinned values the wallet floors use', async () => {
		const alert = vi.fn(async () => {});
		const r = await checkRentDriftAndAlert(connAt(3_000), alert);
		expect(r.drifted).toBe(true);
		expect(alert).toHaveBeenCalledTimes(1);
		const [title, detail, opts] = alert.mock.calls[0];
		expect(title).toMatch(/rent/i);
		expect(detail).toContain('165 bytes: live 879000 > pinned 754475');
		expect(opts).toEqual({ signature: 'solana-rent-drift' });
	});

	it('never alerts on an unreadable RPC', async () => {
		const alert = vi.fn(async () => {});
		const conn = { getMinimumBalanceForRentExemption: vi.fn(async () => { throw new Error('down'); }) };
		const r = await checkRentDriftAndAlert(conn, alert);
		expect(r.unreadable).toBe(true);
		expect(alert).not.toHaveBeenCalled();
	});
});
