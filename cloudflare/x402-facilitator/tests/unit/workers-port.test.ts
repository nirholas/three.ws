/**
 * Tests for the changes the Workers port makes to the upstream code:
 * testnet networks with the TESTNET_ONLY latch, and the /stats index resuming
 * from durable storage instead of rescanning from STATS_FROM_BLOCK.
 */
import { encodeAbiParameters, encodeEventTopics, erc20Abi, type PublicClient } from 'viem';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ARBITRUM_SEPOLIA, BASE_SEPOLIA, USDC_BASE_SEPOLIA, USDS_ARBITRUM } from '../../src/assets.js';
import { loadConfig } from '../../src/config.js';
import { createFacilitator } from '../../src/facilitator.js';
import { createLogger } from '../../src/logger.js';
import { SettlementIndex, type Settlement, type SettlementStore } from '../../src/stats.js';

const log = createLogger('error');
// Anvil's published development key #2: a well-known test key that never holds real funds.
const DEV_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

describe('testnet configuration', () => {
  it('enables only the Sepolia networks when mainnet is switched off', () => {
    const config = loadConfig({
      FACILITATOR_PRIVATE_KEY: DEV_KEY,
      TESTNET_ONLY: 'true',
      ENABLE_ARBITRUM: 'false',
      ENABLE_BASE_SEPOLIA: 'true',
      ENABLE_ARBITRUM_SEPOLIA: 'true',
    });
    expect(config.networks.map((n) => n.network)).toEqual([ARBITRUM_SEPOLIA, BASE_SEPOLIA]);
  });

  it('refuses to start with TESTNET_ONLY while Arbitrum One is still on by default', () => {
    expect(() => loadConfig({ FACILITATOR_PRIVATE_KEY: DEV_KEY, TESTNET_ONLY: 'true', ENABLE_BASE_SEPOLIA: 'true' })).toThrow(
      /TESTNET_ONLY is set but mainnet networks are enabled \(eip155:42161\)/,
    );
  });

  it('refuses to start with TESTNET_ONLY when Base mainnet is enabled', () => {
    expect(() =>
      loadConfig({ FACILITATOR_PRIVATE_KEY: DEV_KEY, TESTNET_ONLY: 'true', ENABLE_ARBITRUM: 'false', ENABLE_BASE: 'true' }),
    ).toThrow(/eip155:8453/);
  });

  it('registers the exact scheme on the testnets and lists test USDC as an asset', async () => {
    const config = loadConfig({
      FACILITATOR_PRIVATE_KEY: DEV_KEY,
      TESTNET_ONLY: 'true',
      ENABLE_ARBITRUM: 'false',
      ENABLE_BASE_SEPOLIA: 'true',
    });
    const app = createApp(createFacilitator(config, log), config, log);
    const supported = (await (await app.request('/supported')).json()) as { kinds: Array<{ scheme: string; network: string }> };
    expect(supported.kinds).toContainEqual(expect.objectContaining({ scheme: 'exact', network: BASE_SEPOLIA }));
    const assets = (await (await app.request('/assets')).json()) as { assets: Array<{ network: string; asset: string }> };
    expect(assets.assets).toEqual([expect.objectContaining({ network: BASE_SEPOLIA, asset: USDC_BASE_SEPOLIA.address })]);
    // The demo and /stats are Arbitrum One features, so a testnet-only run does not mount them.
    expect((await app.request('/stats')).status).toBe(404);
  });
});

class MemoryStore implements SettlementStore {
  scannedTo: bigint | undefined;
  rows: Settlement[] = [];
  saves = 0;
  load() {
    return this.scannedTo === undefined ? undefined : { scannedTo: this.scannedTo, settlements: [...this.rows] };
  }
  save(scannedTo: bigint, found: Settlement[]) {
    this.saves += 1;
    this.scannedTo = scannedTo;
    for (const s of found) if (!this.rows.some((r) => r.transaction === s.transaction)) this.rows.push(s);
  }
}

const FROM = 1_000_000n;
const PAYER = '0x1111111111111111111111111111111111111111';
const PAYEE = '0x2222222222222222222222222222222222222222';

/** A chain with one USDs settlement per entry in `at`, counting getLogs range scans. */
function chain(head: bigint, at: bigint[]) {
  const usds = USDS_ARBITRUM.address.toLowerCase();
  const ranges: Array<[bigint, bigint]> = [];
  const tx = (b: bigint) => `0x${b.toString(16).padStart(64, '0')}` as const;
  const blockHash = (b: bigint) => `0x${(b + 1n).toString(16).padStart(64, 'f')}` as const;
  const client = {
    getBlockNumber: async () => head,
    getLogs: async (args: { address: string; fromBlock?: bigint; toBlock?: bigint; blockHash?: string }) => {
      if (args.address.toLowerCase() === usds) {
        const block = at.find((b) => blockHash(b) === args.blockHash)!;
        return [{
          address: USDS_ARBITRUM.address, transactionHash: tx(block), blockHash: blockHash(block), blockNumber: block,
          topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: PAYER, to: PAYEE } }),
          data: encodeAbiParameters([{ type: 'uint256' }], [10n ** 15n]),
        }];
      }
      ranges.push([args.fromBlock!, args.toBlock!]);
      return at
        .filter((b) => args.fromBlock! <= b && b <= args.toBlock!)
        .map((b) => ({ transactionHash: tx(b), blockHash: blockHash(b), blockNumber: b, topics: [], data: '0x' }));
    },
  };
  return { client: client as unknown as PublicClient, ranges };
}

describe('settlement index with durable storage', () => {
  it('saves progress per chunk and a restarted index resumes without rescanning', async () => {
    const store = new MemoryStore();
    const first = chain(FROM + 1_000_000n, [FROM + 10n, FROM + 500_000n]);
    const index = new SettlementIndex(first.client, FROM, log, store);
    await index.refresh();
    expect(index.snapshot().settlements).toBe(2);
    expect(store.rows).toHaveLength(2);
    expect(store.scannedTo).toBe(FROM + 1_000_000n - 5n);
    expect(store.saves).toBeGreaterThan(1);

    // A new instance (a Durable Object restart) on a chain that grew by 1,000 blocks with one new settlement.
    const second = chain(FROM + 1_001_000n, [FROM + 10n, FROM + 500_000n, FROM + 1_000_500n]);
    const restarted = new SettlementIndex(second.client, FROM, log, store);
    expect(restarted.snapshot().settlements).toBe(2);
    expect(restarted.snapshot().volumeFormatted).toBe('0.002');
    await restarted.refresh();
    // Only the new blocks were scanned.
    expect(second.ranges).toEqual([[FROM + 1_000_000n - 4n, FROM + 1_001_000n - 5n]]);
    const s = restarted.snapshot();
    expect(s.settlements).toBe(3);
    expect(s.recent[0].block).toBe((FROM + 1_000_500n).toString());
    expect(s.recent.map((r) => r.block)).toEqual([FROM + 1_000_500n, FROM + 500_000n, FROM + 10n].map(String));
  });

  it('ignores saved progress older than STATS_FROM_BLOCK', async () => {
    const store = new MemoryStore();
    store.scannedTo = FROM - 100n;
    const { client, ranges } = chain(FROM + 1_000n, []);
    const index = new SettlementIndex(client, FROM, log, store);
    expect(BigInt(index.snapshot().scannedToBlock)).toBe(FROM - 1n);
    await index.refresh();
    expect(ranges[0][0]).toBe(FROM);
  });
});
