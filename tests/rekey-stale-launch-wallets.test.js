import { describe, it, expect } from 'vitest';

// The batch re-key tool abandons a wallet's address and mints a new one. It may
// only do that for a secret that is truly gone (sealed under a retired key), never
// for one Cloud KMS would not open right now: an outage, or an operator shell
// without the KMS key, says nothing about the wallet.

const { launchWalletState } = await import('../scripts/rekey-stale-launch-wallets.mjs');

const kmsError = (code, retryable) => Object.assign(new Error('[secret-box] Cloud KMS open unavailable: KMS answered HTTP 403.'), { name: 'SecretBoxKmsError', code, retryable });

describe('rekey-stale-launch-wallets: which wallets may be re-keyed', () => {
	it('leaves a wallet that opens alone', async () => {
		await expect(launchWalletState('v2:ok', async () => ({}))).resolves.toBe('ok');
	});

	it('re-keys only a secret sealed under a key nobody holds', async () => {
		const wrongKey = Object.assign(new Error('The operation failed for an operation-specific reason'), { name: 'OperationError' });
		await expect(launchWalletState('v2:dead', async () => { throw wrongKey; })).resolves.toBe('unrecoverable');
		await expect(launchWalletState(null, async () => ({}))).resolves.toBe('unrecoverable');
	});

	it('never re-keys on a Cloud KMS failure, outage or missing key alike', async () => {
		for (const err of [kmsError('secret_box_kms_unavailable', true), kmsError('secret_box_kms_not_configured', false), kmsError('secret_box_kms_key_not_allowed', false)]) {
			await expect(launchWalletState('kms1:x', async () => { throw err; })).rejects.toBe(err);
		}
	});

	it('stops on an unrelated error instead of reading it as a lost key', async () => {
		const boom = new Error('ECONNRESET');
		await expect(launchWalletState('v2:x', async () => { throw boom; })).rejects.toBe(boom);
	});
});
