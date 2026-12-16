// Reads Base: the latest block, a USDC balance, and USDC payments to one address.
import { USDC } from './checkout.js';

// Tenderly comes first: it answers Cloudflare and searches long block ranges. The others often refuse one or the other.
const PUBLIC_RPCS = ['https://gateway.tenderly.co/public/base', 'https://base.drpc.org', 'https://base-rpc.publicnode.com'];
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const pad = (address) => address.slice(2).toLowerCase().padStart(64, '0');
const hex = (n) => `0x${n.toString(16)}`;

export function makeBase(env, fetcher = fetch) {
  const rpcs = env.BASE_RPC ? [env.BASE_RPC] : PUBLIC_RPCS;
  async function call(method, params) {
    let last;
    for (const rpc of rpcs) {
      try {
        const r = await fetcher(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(5_000) });
        const { result, error } = await r.json();
        if (result !== undefined && result !== null && !error) return result;
        last = new Error(error?.message ?? `RPC answered ${r.status}`);
      } catch (e) { last = e; }
    }
    throw last;
  }
  return {
    block: async () => Number(BigInt(await call('eth_blockNumber', []))),
    balance: async (address) => BigInt(await call('eth_call', [{ to: USDC, data: `0x70a08231${pad(address)}` }, 'latest'])),
    async payments(to, fromBlock, toBlock) {
      const logs = await call('eth_getLogs', [{ address: USDC, fromBlock: hex(fromBlock), toBlock: hex(toBlock), topics: [TRANSFER, null, `0x${pad(to)}`] }]);
      return logs.filter((l) => !l.removed).map((l) => ({ amount: Number(BigInt(l.data)), tx: l.transactionHash, key: `${l.transactionHash}:${Number(l.logIndex)}` }));
    },
  };
}
