import { concatHex, keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { makeBase } from './base.js';
import { CheckoutError, parseCheckout, payCheckout, quoteCheckout, usd } from './checkout.js';
import { designTrophy, standardDesign } from './design.js';

const JOB_ID = /^job_[0-9a-f]{32}$/;
/** The maker earns into its own wallet, derived from the customer's key so there is one secret to keep. */
export const makerKey = (key) => keccak256(concatHex([key, toHex('checkout-agent/maker')]));

export function makeService(env, ledger, fetcher = fetch) {
  const perCheckout = BigInt(env.MAX_PER_CHECKOUT);
  const total = Number(env.MAX_TOTAL);
  const base = makeBase(env, fetcher);
  const account = () => {
    if (!env.BUYER_PRIVATE_KEY) throw new CheckoutError('no_wallet', 'The agent has no wallet yet.', 503);
    return privateKeyToAccount(env.BUYER_PRIVATE_KEY);
  };
  const maker = () => { account(); return privateKeyToAccount(makerKey(env.BUYER_PRIVATE_KEY)).address; };
  const viewJob = (j) => ({ id: j.id, brief: j.brief, status: j.status, amount: String(j.price), display: usd(j.price), payTo: maker(), transaction: j.tx, design: j.design });
  async function lookForPayment(job) {
    const to = Math.min(await base.block(), job.cursor + 8_999);
    if (to < job.cursor) return;
    const hit = (await base.payments(maker(), job.cursor, to)).find((p) => p.amount === job.price);
    if (hit) await ledger.paid(job.id, hit.tx, hit.key);
    // Look at the newest blocks twice: a node can report a block before it has that block's logs.
    else await ledger.scanned(job.id, to - 10);
  }
  async function work(job) {
    const attempt = await ledger.claim(job.id);
    if (!attempt) return;
    try { await ledger.deliver(job.id, attempt > 3 ? standardDesign(job.brief) : await designTrophy(env.AI, job.brief)); }
    catch (e) { console.error('design failed', attempt, e?.message); await ledger.unclaim(job.id); }
  }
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
      const balance = await base.balance(address).then(usd, () => null);
      return { address, balance, budgetLeft: usd(Math.max(0, total - spent)), perCheckout: usd(perCheckout) };
    },
    async hire(brief) {
      const text = String(brief ?? '').replace(/\s+/g, ' ').trim();
      if (text.length < 3 || text.length > 200) throw new CheckoutError('brief', 'Describe the trophy in 3 to 200 characters.');
      maker();
      const block = await base.block().catch(() => { throw new CheckoutError('base_down', 'Base is not answering. Try again.', 502); });
      const id = `job_${[...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
      if (!(await ledger.openJob(id, text, Number(env.JOB_PRICE), block))) throw new CheckoutError('busy', 'The agent is fully booked today.', 409);
      return viewJob(await ledger.job(id));
    },
    async job(id) {
      let job = JOB_ID.test(id ?? '') ? await ledger.job(id) : null;
      if (!job) throw new CheckoutError('no_job', 'There is no such job.', 404);
      if (job.status === 'waiting' && await ledger.due(id)) {
        await lookForPayment(job).catch((e) => console.error('payment lookup failed', e?.message));
        job = await ledger.job(id);
      }
      if (job.status === 'paid' || job.status === 'working') { await work(job); job = await ledger.job(id); }
      return viewJob(job);
    },
  };
}
