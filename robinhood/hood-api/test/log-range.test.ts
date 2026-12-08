// Robinhood Chain's public RPC rejects any eth_getLogs request spanning more
// than 100,000 blocks ("query spans N blocks, but only 100000 are allowed for
// this request"). getCandles used to scan in 900,000-block chunks, so every
// candle request died with a 502. This client answers like the real node: it
// throws on a wider span, so the scan must chunk under the cap to succeed.

import { describe, expect, it } from 'vitest'
import { getCandles } from '../src/upstreams/dex.js'
import { GET_LOGS_MAX_BLOCK_RANGE } from '../src/lib/rpc-limits.js'

const TOKEN = '0x1111111111111111111111111111111111111111'
const POOL = '0x2222222222222222222222222222222222222222'

function cappedRpcClient(latest: bigint) {
  const spans: bigint[] = []
  const client = {
    public: {
      multicall: async ({ contracts, allowFailure }: { contracts: unknown[]; allowFailure: boolean }) =>
        allowFailure
          ? contracts.map((_, i) => (i === 0 ? { status: 'success', result: POOL } : { status: 'failure' }))
          : contracts.map(() => 1_000_000n),
      readContract: async () => TOKEN,
      getBlockNumber: async () => latest,
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ timestamp: 1_700_000_000n + blockNumber / 10n }),
      getLogs: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
        const span = toBlock - fromBlock + 1n
        if (span > 100_000n) throw new Error(`query spans ${span} blocks, but only 100000 are allowed for this request`)
        spans.push(span)
        return []
      },
    },
  }
  return { client, spans }
}

describe('eth_getLogs block range', () => {
  it('pins the cap the public RPC enforces', () => {
    expect(GET_LOGS_MAX_BLOCK_RANGE).toBe(100_000n)
  })

  it('getCandles scans a full day of blocks in chunks the RPC accepts', async () => {
    const { client, spans } = cappedRpcClient(5_000_000n)
    const series = await getCandles(client as never, TOKEN, 3000, { interval: '1h' })
    expect(series).not.toBeNull()
    expect(spans.length).toBeGreaterThanOrEqual(9)
    expect(spans.every((s) => s <= GET_LOGS_MAX_BLOCK_RANGE)).toBe(true)
  })
})
