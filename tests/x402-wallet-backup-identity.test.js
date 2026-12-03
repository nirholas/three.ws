// Which Google identity the x402 wallet backup calls Cloud KMS as
// (api/_lib/x402/wallet-custody.js default deps).
//
// The backup key (X402_WALLET_BACKUP_KMS_KEY) grants encrypt/decrypt to the
// Cloud Run runtime service account only. The API also carries
// GCP_SERVICE_ACCOUNT_JSON, an exported key for a different account with no
// binding on the backup key, and getGcpAccessToken prefers it. Backup calls that
// went through that path were refused with a 403, so a pool wallet could not be
// minted with its backup copy. They must use the runtime identity, the same rule
// secret-box follows: an exported key sitting in the env must not be the one that
// can open wallet keys.
//
// Real wallet-custody, secret-box and KMS envelope code run. Only the token
// sources and the Cloud KMS HTTP call are stand-ins; the stand-in KMS refuses any
// bearer that is not the runtime identity, as the real key policy does.

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { Keypair } from '@solana/web3.js';

const RUNTIME_TOKEN = 'runtime-service-account-token';
const EXPORTED_KEY_TOKEN = 'exported-service-account-json-token';
const KEY = 'projects/p/locations/us-central1/keyRings/x402-wallet-custody/cryptoKeys/wallet-backup';

const seen = vi.hoisted(() => ({ bearers: [] }));

vi.mock('../api/_lib/gcp-auth.js', async (importOriginal) => ({
	...(await importOriginal()),
	getGcpAccessToken: async () => 'exported-service-account-json-token',
	getRuntimeAccessToken: async () => 'runtime-service-account-token',
}));

vi.mock('../api/_lib/upstream-fetch.js', async (importOriginal) => {
	const actual = await importOriginal();
	const flip = (b) => Buffer.from(b).map((x) => x ^ 0x5a);
	return {
		...actual,
		fetchUpstream: async (url, init) => {
			if (!String(url).startsWith('https://cloudkms.googleapis.com/')) return actual.fetchUpstream(url, init);
			const bearer = String(init.headers.authorization).replace(/^Bearer /, '');
			seen.bearers.push(bearer);
			if (bearer !== 'runtime-service-account-token') {
				return new Response(JSON.stringify({ error: { code: 403, message: 'Permission cloudkms.cryptoKeyVersions.useToEncrypt denied' } }), { status: 403 });
			}
			const body = JSON.parse(init.body);
			if (String(url).endsWith(':encrypt')) {
				return new Response(JSON.stringify({ ciphertext: flip(Buffer.from(body.plaintext, 'base64')).toString('base64') }));
			}
			return new Response(JSON.stringify({ plaintext: flip(Buffer.from(body.ciphertext, 'base64')).toString('base64') }));
		},
	};
});

let custody;

beforeAll(async () => {
	process.env.WALLET_ENCRYPTION_KEY = 'backup-identity-test-key-0123456789abcdef0123';
	process.env.X402_WALLET_BACKUP_KMS_KEY = KEY;
	custody = await import('../api/_lib/x402/wallet-custody.js');
});

beforeEach(() => {
	seen.bearers = [];
});

describe('x402 wallet backup KMS identity', () => {
	it('seals a new wallet\'s backup as the runtime service account', async () => {
		const kp = Keypair.generate();
		const { backup } = await custody.sealNewWalletKey(kp);
		expect(backup).toMatch(/^kms1:/);
		expect(seen.bearers.length).toBeGreaterThan(0);
		expect(new Set(seen.bearers)).toEqual(new Set([RUNTIME_TOKEN]));
		expect(seen.bearers).not.toContain(EXPORTED_KEY_TOKEN);
	});

	it('recovers a wallet from its backup as the runtime service account', async () => {
		const kp = Keypair.generate();
		const { backup } = await custody.sealNewWalletKey(kp);
		seen.bearers = [];
		const recovered = await custody.recoverWalletKeypair({
			pubkey: kp.publicKey.toBase58(),
			encrypted_secret: 'v1:primary-copy-that-no-longer-opens',
			backup_secret: backup,
		});
		expect(recovered.publicKey.toBase58()).toBe(kp.publicKey.toBase58());
		expect(new Set(seen.bearers)).toEqual(new Set([RUNTIME_TOKEN]));
	});
});
