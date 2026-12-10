/**
 * /api/agenc/get-task: an AgenC account in an older layout is a 404, not a 500.
 *
 * The platform's own ledger (`recent-tasks`, the /agenc/embodied feed) lists
 * devnet tasks the Agora citizens posted on 2026-08-06 under AgenC program
 * GN69CoBM..., a deployment from before the bundled IDL moved to HJsZ5... Those
 * accounts carry the Task discriminator but 382 bytes of the old layout, so the
 * current Anchor coder runs off the end of the buffer and throws a RangeError
 * ("offset ... must be >= 0 and <= 372. Received 392"). `readAccount` only knew
 * the discriminator and missing-account messages, so the RangeError escaped and
 * every click on one of those feed entries answered an opaque 500
 * (2026-12-10, ref bb1bca15f409efd8).
 *
 * The decode is deterministic: the account is not a task this program can
 * read, which is exactly what the handler's honest 404 already says. The error
 * here comes from the real Anchor coder and the real bundled IDL.
 */

import { describe, expect, it, vi } from 'vitest';
import { BorshAccountsCoder } from '@coral-xyz/anchor';
import { AGENC_COORDINATION_IDL } from '@tetsuo-ai/protocol';

vi.mock('../api/_lib/db.js', () => ({
	sql: () => Promise.resolve([]),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));

const { readAccount } = await import('../api/agenc/[action].js');

const coder = new BorshAccountsCoder(AGENC_COORDINATION_IDL);
const taskDef = AGENC_COORDINATION_IDL.accounts.find((a) => a.name === 'Task');

// The on-chain size of the 2026-08-06 devnet task accounts (owner GN69CoBM...).
const legacyTask = Buffer.concat([Buffer.from(taskDef.discriminator), Buffer.alloc(382 - 8)]);

describe('readAccount', () => {
	it('treats a task account in an older layout as no task, not a server error', async () => {
		await expect(readAccount(async () => coder.decode('Task', legacyTask))).resolves.toBeNull();
	});

	it('still re-throws failures that are not about the account itself', async () => {
		const rpcDown = new Error('fetch failed');
		await expect(readAccount(async () => Promise.reject(rpcDown))).rejects.toBe(rpcDown);
		const bug = new RangeError('Invalid array length');
		await expect(readAccount(async () => Promise.reject(bug))).rejects.toBe(bug);
	});
});
