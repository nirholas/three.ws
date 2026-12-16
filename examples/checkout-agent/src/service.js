import { privateKeyToAccount } from 'viem/accounts';
import { CheckoutError, USDC, parseCheckout, payCheckout, quoteCheckout, usd } from './checkout.js';

const RPCS = ['https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://mainnet.base.org'];

export function makeService(env, ledger, fetcher = fetch) {
  const perCheckout = BigInt(env.MAX_PER_CHECKOUT);
  const total = Number(env.MAX_TOTAL);
  const account = () => {
    if (!env.BUYER_PRIVATE_KEY) throw new CheckoutError('no_wallet', 'The agent has no wallet yet.', 503);
    return privateKeyToAccount(env.BUYER_PRIVATE_KEY);
  };
  const checkCap = (amount) => {
    if (BigInt(amount) > perCheckout) throw new CheckoutError('over_limit', `This checkout is ${usd(amount)}. The agent can pay up to ${usd(perCheckout)} at a time.`, 422);
  };
  return {
    async quote(link) {
      const q = await quoteCheckout(parseCheckout(link), fetcher);
      checkCap(q.amount);
      return q;
    },
    async pay(link, amount) {
      const id = parseCheckout(link);
      if (!/^[1-9]\d{0,15}$/.test(String(amount ?? ''))) throw new CheckoutError('no_amount', 'Check the checkout first, then approve its amount.');
      checkCap(amount);
      const signer = account();
      const hold = await ledger.reserve(id, Number(amount), total);
      if (!hold.ok) {
        if (hold.reason === 'budget') throw new CheckoutError('budget', `The agent has reached its ${usd(total)} demo budget.`, 409);
        if (hold.reason === 'paid') throw new CheckoutError('already_paid', 'The agent already paid this checkout.', 409);
        throw new CheckoutError('in_progress', 'A payment for this checkout was already sent. Check its status in Coinbase Business.', 409);
      }
      try {
        const receipt = await payCheckout(id, signer, amount, fetcher);
        await ledger.finish(id, 'paid', receipt.transaction);
        return { ...receipt, payer: signer.address };
      } catch (e) {
        // A known refusal frees the budget. Anything uncertain stays reserved.
        if (e instanceof CheckoutError && !e.signed) await ledger.release(id);
        else await ledger.finish(id, 'unknown', null);
        throw e;
      }
    },
    async wallet() {
      const { address } = account();
      const spent = await ledger.spent();
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: USDC, data: `0x70a08231${address.slice(2).toLowerCase().padStart(64, '0')}` }, 'latest'] });
      let balance = null;
      for (const rpc of RPCS) {
        try {
          const r = await fetcher(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(4_000) });
          const { result } = await r.json();
          if (/^0x[0-9a-f]{1,64}$/i.test(result ?? '')) { balance = usd(BigInt(result)); break; }
        } catch { /* next RPC */ }
      }
      return { address, balance, budgetLeft: usd(Math.max(0, total - spent)), perCheckout: usd(perCheckout) };
    },
  };
}
