// Signer floor overrides: SIGNER_MIN_SOL_<NAME> replaces a registry floor at
// load, so an operator can raise or lower a wallet's alert floor without a deploy.
import { describe, it, expect } from 'vitest';

describe('signer floor env overrides', () => {
	it('SIGNER_MIN_SOL_<NAME> overrides a registry floor at load', async () => {
		process.env.SIGNER_MIN_SOL_COIN_LAUNCHER_MASTER = '0.05';
		const { SOLANA_SIGNERS } = await import('../api/_lib/solana-signers.js?floor-override');
		const spec = SOLANA_SIGNERS.find((s) => s.name === 'coin-launcher-master');
		expect(spec.minSol).toBe(0.05);
		delete process.env.SIGNER_MIN_SOL_COIN_LAUNCHER_MASTER;
	});
});
