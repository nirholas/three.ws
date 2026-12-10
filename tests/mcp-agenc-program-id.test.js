/**
 * mcp-server AgenC tools: derive PDAs under the program they read from.
 *
 * `getAgenCClient` builds its Anchor `Program` from the bundled
 * AGENC_COORDINATION_IDL, so every read (`getTask`, `getAgent`,
 * `getTasksByCreator`) runs against the IDL's address. It reported and derived
 * PDAs with a different id: `@tetsuo-ai/sdk`'s PROGRAM_ID on mainnet and a
 * hardcoded 2026-03-22 devnet id, both `6UcJz...`. So `agenc_get_task` with
 * creator + taskId and `agenc_get_agent` with an agentId computed an address
 * under a program the read never touches and answered not_found for accounts
 * that exist. The /api/agenc bridge and @three-ws/solana-agent already take the
 * program id from the program itself; the MCP client must do the same.
 *
 * `agenc_list_tasks` also promised a task PDA for each task (and told callers
 * to pass it to agenc_get_task) without ever returning one.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PublicKey } from '@solana/web3.js';
import { deriveTaskPda } from '@tetsuo-ai/sdk';
import { getAgenCClient } from '../mcp-server/src/tools/agenc-client.js';
import { listTaskRow } from '../mcp-server/src/tools/agenc-list-tasks.js';

const IDL_ADDRESS = 'HJsZ53Zb27b8QMRbQpuDngE44AdwCGxvEZr61Zmxw1xK';

describe('mcp-server AgenC client program id', () => {
	for (const cluster of ['mainnet', 'devnet']) {
		it(`${cluster}: derives and reports the id of the program it reads`, () => {
			const client = getAgenCClient(cluster);
			expect(client.program.programId.toBase58()).toBe(IDL_ADDRESS);
			expect(client.programId.toBase58()).toBe(client.program.programId.toBase58());
		});
	}

	it('the list-tasks tool does not point callers at the stale program', () => {
		const src = readFileSync(new URL('../mcp-server/src/tools/agenc-list-tasks.js', import.meta.url), 'utf8');
		expect(src).not.toMatch(/6UcJzbT/);
	});

	it('list-tasks returns each task PDA, derived under the program it read', () => {
		const client = getAgenCClient('mainnet');
		const creator = new PublicKey('FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump');
		const taskId = new Uint8Array(32).fill(7);
		const row = listTaskRow(
			{ taskId, state: 0, rewardAmount: 5n, rewardMint: null, deadline: 0, currentWorkers: 0, maxWorkers: 1, completedAt: null, constraintHash: null },
			creator,
			client.programId,
		);
		expect(row.taskPda).toBe(deriveTaskPda(creator, taskId, new PublicKey(IDL_ADDRESS)).toBase58());
		expect(row.state).toBe('Open');
	});
});
