// Reads and pays one Coinbase Business checkout over x402.
import { x402Client, x402HTTPClient } from '@x402/core/client';
import { AuthCaptureEvmScheme } from '@x402/evm/auth-capture/client';

export const BASE = 'eip155:8453';
export const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const API = 'https://api.cdp.coinbase.com/platform/v2/payment-sessions';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const HUMAN = new RegExp(`^/payment-sessions/(paymentSession_${UUID})/?$`, 'i');
const AGENT = new RegExp(`^/platform/v2/payment-sessions/(paymentSession_${UUID})/authorizations/x402/?$`, 'i');

export class CheckoutError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

/** Accepts the normal checkout link or the x402_url. Only the session id is kept, so we never fetch a caller's host. */
export function parseCheckout(input) {
  let url;
  try { url = new URL(String(input ?? '').trim()); } catch { throw new CheckoutError('bad_link', 'That is not a link. Paste the full checkout link.'); }
  if (url.protocol === 'https:' && !url.port && !url.username) {
    const match = (url.hostname === 'payments.coinbase.com' && HUMAN.exec(url.pathname))
      || (url.hostname === 'api.cdp.coinbase.com' && AGENT.exec(url.pathname));
    if (match) return match[1];
  }
  throw new CheckoutError('bad_link', 'That is not a Coinbase Business checkout link. It should start with https://payments.coinbase.com/payment-sessions/');
}

export const x402Url = (id) => `${API}/${id}/authorizations/x402`;
export const usd = (atomic) => {
  const s = BigInt(atomic).toString().padStart(7, '0');
  const frac = s.slice(-6).replace(/0{1,4}$/, '');
  return `$${s.slice(0, -6)}.${frac}`;
};

/** The only payment we will sign: USDC on Base, EIP-3009, through the audited escrow the library pins. */
export function pickOption(required) {
  const option = (required?.accepts ?? []).find((a) =>
    a.scheme === 'auth-capture' && a.network === BASE
    && String(a.asset).toLowerCase() === USDC.toLowerCase()
    && (a.extra?.assetTransferMethod ?? 'eip3009') === 'eip3009'
    && /^[1-9]\d*$/.test(String(a.amount)));
  if (!option) throw new CheckoutError('unsupported', 'This checkout does not offer USDC on Base to agents.', 422);
  return option;
}

async function challenge(id, fetcher) {
  let res;
  try { res = await fetcher(x402Url(id), { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(12_000) }); }
  catch { throw new CheckoutError('unreachable', 'Coinbase did not answer. Try again.', 502); }
  const body = await res.json().catch(() => undefined);
  if (res.status === 404) throw new CheckoutError('not_found', 'Coinbase cannot find this checkout. Check the link.', 404);
  if (res.status !== 402) throw new CheckoutError('not_payable', body?.errorMessage || `This checkout cannot be paid right now (Coinbase answered ${res.status}).`, 409);
  const http = new x402HTTPClient(new x402Client());
  try { return http.getPaymentRequiredResponse((n) => res.headers.get(n), body); }
  catch { throw new CheckoutError('bad_challenge', 'Coinbase sent payment terms this agent could not read.', 502); }
}

const describe = (id, required, option) => ({
  id, amount: String(option.amount), display: usd(option.amount), payTo: option.payTo,
  description: String(required.resource?.description ?? '').slice(0, 200),
});

export async function quoteCheckout(id, fetcher = fetch) {
  const required = await challenge(id, fetcher);
  return describe(id, required, pickOption(required));
}

/**
 * Pays once. `expected` is the amount the person approved; a different amount is refused.
 * A CheckoutError with `signed: true` means a signature left the building and the outcome is unknown.
 */
export async function payCheckout(id, account, expected, fetcher = fetch) {
  const required = await challenge(id, fetcher);
  const option = pickOption(required);
  if (String(option.amount) !== String(expected)) throw new CheckoutError('amount_changed', `The amount is now ${usd(option.amount)}. Check it again before paying.`, 409);

  const client = new x402Client().register(BASE, new AuthCaptureEvmScheme(account));
  const http = new x402HTTPClient(client);
  let headers;
  try {
    const payload = await client.createPaymentPayload({ ...required, accepts: [option] });
    headers = http.encodePaymentSignatureHeader(payload);
  } catch (e) { throw new CheckoutError('not_signed', `The agent refused to sign: ${e.message}`, 422); }

  let res;
  try { res = await fetcher(x402Url(id), { method: 'POST', headers, redirect: 'manual', signal: AbortSignal.timeout(25_000) }); }
  catch { throw Object.assign(new CheckoutError('unknown', 'The payment was sent but Coinbase did not confirm it. Check the checkout before trying again.', 504), { signed: true }); }
  const text = await res.text().catch(() => '');
  if (res.status === 402) {
    let reason = '';
    try { reason = http.getPaymentRequiredResponse((n) => res.headers.get(n), JSON.parse(text || '{}')).error ?? ''; } catch { /* no reason given */ }
    throw new CheckoutError('declined', `Coinbase declined the payment${reason ? `: ${String(reason).slice(0, 200)}` : '.'}`, 402);
  }
  if (!res.ok) throw Object.assign(new CheckoutError('unknown', `Coinbase answered ${res.status} after the payment was signed. Check the checkout before trying again.`, 502), { signed: true });
  let settle = {};
  try { settle = http.getPaymentSettleResponse((n) => res.headers.get(n)); } catch { /* 200 without a receipt header */ }
  const transaction = /^0x[0-9a-f]{64}$/i.test(settle.transaction ?? '') ? settle.transaction : null;
  return { ...describe(id, required, option), transaction };
}
