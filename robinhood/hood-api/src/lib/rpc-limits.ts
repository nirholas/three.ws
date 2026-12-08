/**
 * Widest block range one `eth_getLogs` request may span on Robinhood Chain's
 * public RPC. The node rejects anything larger with "query spans N blocks, but
 * only 100000 are allowed for this request" (verified against
 * https://rpc.mainnet.chain.robinhood.com), which surfaced as a 502 on every
 * endpoint that scans launchpad or swap logs. Every log scan must chunk to at
 * most this many blocks.
 */
export const GET_LOGS_MAX_BLOCK_RANGE = 100_000n
