// GET /api/health's wallet probe round-tripped a canary through the secret box's
// default write path only. With WALLET_KMS_KEY set and writes on `opt-in`, that
// path is the env key, so nothing in production ever proved the runtime could
// reach the Cloud HSM key: a missing IAM grant or a wrong key name read healthy
// until an owner-sealed agent tried to sign. docs/ops/wallet-kms.md promised such
// a canary. The probe now seals and opens one through the configured KMS key.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const KEY = 'projects/aerial-vehicle-466722-p5/locations/us-central1/keyRings/wallet-custody/cryptoKeys/secret-box';
const box = {
	encryptSecret: vi.fn(async (p) => `v2:${p}`),
	decryptSecret: vi.fn(async (c) => c.slice(3)),
	walletKmsKey: vi.fn(() => null),
	walletKmsWriteMode: vi.fn(() => 'opt-in'),
	sealWithKmsKey: vi.fn(async (p, k) => `kms1:${k}:${p}`),
	openWithKmsKey: vi.fn(async (c, k) => (c.startsWith(`kms1:${k}:`) ? c.slice(`kms1:${k}:`.length) : null)),
};
vi.mock('../api/_lib/secret-box.js', () => box);
vi.mock('../api/_lib/ops/subsystem-health.js', () => ({
	gatherSubsystemHealth: async () => ({ subsystems: [{ name: 'database', status: 'ok' }] }),
}));

const { gatherHealth, resetKmsCanaryCache } = await import('../api/_lib/health-probes.js');
const kmsCheck = (h) => h.probes.wallet.checks.find((c) => c.name === 'secret_box_kms');

describe('health: Cloud KMS custody canary', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		resetKmsCanaryCache();
		box.walletKmsKey.mockReturnValue(null);
		box.walletKmsWriteMode.mockReturnValue('opt-in');
	});
	afterEach(() => vi.useRealTimers());

	it('adds no KMS check on a service without WALLET_KMS_KEY', async () => {
		const h = await gatherHealth();
		expect(kmsCheck(h)).toBeUndefined();
		expect(box.sealWithKmsKey).not.toHaveBeenCalled();
	});

	it('seals and opens a canary through the configured key', async () => {
		box.walletKmsKey.mockReturnValue(KEY);
		const h = await gatherHealth();
		expect(kmsCheck(h)).toEqual({ name: 'secret_box_kms', status: 'ok' });
		expect(box.sealWithKmsKey).toHaveBeenCalledWith(expect.stringMatching(/^health-/), KEY);
		expect(box.openWithKmsKey).toHaveBeenCalledWith(expect.stringMatching(/^kms1:/), KEY);
	});

	it('reads degraded when KMS refuses in opt-in mode, down once every write is sealed', async () => {
		box.walletKmsKey.mockReturnValue(KEY);
		box.sealWithKmsKey.mockRejectedValue(Object.assign(new Error('PERMISSION_DENIED'), { code: 'secret_box_kms_unavailable' }));
		let h = await gatherHealth();
		expect(kmsCheck(h).status).toBe('degraded');
		expect(h.probes.wallet.detail).toMatch(/PERMISSION_DENIED/);

		resetKmsCanaryCache();
		box.walletKmsWriteMode.mockReturnValue('all');
		h = await gatherHealth();
		expect(kmsCheck(h).status).toBe('down');
		box.sealWithKmsKey.mockImplementation(async (p, k) => `kms1:${k}:${p}`);
	});

	it('spends at most one KMS round trip a minute on a public endpoint', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		box.walletKmsKey.mockReturnValue(KEY);
		await gatherHealth();
		await gatherHealth();
		expect(box.sealWithKmsKey).toHaveBeenCalledTimes(1);
		vi.setSystemTime(Date.now() + 61_000);
		await gatherHealth();
		expect(box.sealWithKmsKey).toHaveBeenCalledTimes(2);
	});
});
