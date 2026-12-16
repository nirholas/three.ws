import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { recoverTypedDataAddress } from 'viem';
import { parseCheckout, usd, USDC } from '../src/checkout.js';
import { makeService } from '../src/service.js';
import { handleRpc } from '../src/mcp.js';

const ID = 'paymentSession_82c879c1-84e1-44ed-a8c2-1ac239cf09ad';
const LINK = `https://payments.coinbase.com/payment-sessions/${ID}`;
const KEY = generatePrivateKey();
const me = privateKeyToAccount(KEY).address;
const TX = `0x${'ab'.repeat(32)}`;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const now = () => Math.floor(Date.now() / 1000);
const terms = (over = {}, extra = {}) => ({
  x402Version: 2, error: 'PAYMENT-SIGNATURE header is required', resource: { url: 'https://x', description: 'Coffee', mimeType: 'application/json' },
  accepts: [{ scheme: 'auth-capture', network: 'eip155:8453', asset: USDC, amount: '500000', payTo: '0x742d35Cc6634C0532925a3b844Bc454e4438f44e', maxTimeoutSeconds: 300, ...over,
    extra: { name: 'USD Coin', version: '2', captureAuthorizer: '0x1111111111111111111111111111111111111111', feeRecipient: '0x2222222222222222222222222222222222222222', captureDeadline: now() + 3600, refundDeadline: now() + 7200, minFeeBps: 0, maxFeeBps: 100, ...extra } }],
});
// Stands in for Coinbase: challenges, then checks the signature the way USDC would.
function coinbase({ required = terms(), answer = 'ok' } = {}) {
  const seen = { urls: [], payments: [] };
  const fetcher = async (url, init) => {
    seen.urls.push(url);
    const sig = init.headers && Object.entries(init.headers).find(([k]) => k.toLowerCase() === 'payment-signature')?.[1];
    if (!sig) return new Response('{}', { status: 402, headers: { 'payment-required': b64(required) } });
    const p = JSON.parse(Buffer.from(sig, 'base64'));
    seen.payments.push(p);
    if (answer === 'drop') throw new Error('timeout');
    if (answer === 'decline') return new Response('{}', { status: 402, headers: { 'payment-required': b64({ ...required, error: 'insufficient balance' }) } });
    if (answer === 'crash') return new Response('', { status: 500 });
    return new Response('{}', { status: 200, headers: { 'payment-response': b64({ success: true, transaction: TX, network: 'eip155:8453', payer: me }) } });
  };
  return { fetcher, seen };
}
function memoryLedger() {
  const rows = new Map();
  return { rows, spent: () => [...rows.values()].reduce((n, r) => n + r.amount, 0),
    reserve(id, amount, cap) { const r = rows.get(id); if (r) return { ok: false, reason: r.status }; if (this.spent() + amount > cap) return { ok: false, reason: 'budget' }; rows.set(id, { amount, status: 'pending' }); return { ok: true }; },
    finish(id, status) { rows.get(id).status = status; }, release(id) { rows.delete(id); } };
}
const setup = (opts, env = {}) => { const c = coinbase(opts); const ledger = memoryLedger(); return { ...c, ledger, service: makeService({ MAX_PER_CHECKOUT: '1000000', MAX_TOTAL: '5000000', BUYER_PRIVATE_KEY: KEY, ...env }, ledger, c.fetcher) }; };

test('reads both link forms and nothing else', () => {
  assert.equal(parseCheckout(LINK), ID);
  assert.equal(parseCheckout(`https://api.cdp.coinbase.com/platform/v2/payment-sessions/${ID}/authorizations/x402`), ID);
  for (const bad of ['', 'hi', 'https://evil.com/payment-sessions/' + ID, `https://payments.coinbase.com.evil.com/payment-sessions/${ID}`, `http://payments.coinbase.com/payment-sessions/${ID}`, `https://payments.coinbase.com/payment-sessions/${ID}/../../x`, `https://payments.coinbase.com@evil.com/payment-sessions/${ID}`]) assert.throws(() => parseCheckout(bad), { code: 'bad_link' });
});
test('formats money', () => assert.deepEqual(['1', '10000', '500000', '1000000', '12345678'].map(usd), ['$0.000001', '$0.01', '$0.50', '$1.00', '$12.345678']));
test('pays, and the signature is valid for USDC on Base', async () => {
  const { service, seen, ledger } = setup();
  const q = await service.quote(LINK);
  assert.deepEqual([q.display, q.description], ['$0.50', 'Coffee']);
  const r = await service.pay(LINK, q.amount);
  assert.equal(r.transaction, TX);
  const { authorization: a, signature } = seen.payments[0].payload;
  assert.equal(a.value, '500000'); assert.equal(a.from, me);
  const signer = await recoverTypedDataAddress({ domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC }, primaryType: 'ReceiveWithAuthorization', signature,
    types: { ReceiveWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] },
    message: { ...a, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) } });
  assert.equal(signer, me);
  assert.equal(ledger.rows.get(ID).status, 'paid');
  await assert.rejects(service.pay(LINK, q.amount), { code: 'already_paid' });
  assert.equal(seen.payments.length, 1);
});
test('refuses before signing', async () => {
  for (const [opts, amount, code] of [
    [{ required: terms({ amount: '600000' }) }, '500000', 'amount_changed'],
    [{ required: terms({ asset: '0x3333333333333333333333333333333333333333' }) }, '500000', 'unsupported'],
    [{ required: terms({ network: 'eip155:1' }) }, '500000', 'unsupported'],
    [{ required: terms({}, { assetTransferMethod: 'permit2' }) }, '500000', 'unsupported'],
    [{ required: terms({}, { captureDeadline: now() + 90 * 86400 }) }, '500000', 'not_signed'],
    [{ required: terms({}, { authCaptureEscrow: '0x4444444444444444444444444444444444444444' }) }, '500000', 'not_signed'],
    [{}, '1000001', 'over_limit'], [{}, undefined, 'no_amount'], [{}, '-5', 'no_amount'],
  ]) { const s = setup(opts); await assert.rejects(s.service.pay(LINK, amount), { code }); assert.equal(s.seen.payments.length, 0, code); assert.equal(s.ledger.spent(), 0, code); }
});
test('a decline frees the budget, an unknown result keeps it', async () => {
  const d = setup({ answer: 'decline' }); await assert.rejects(d.service.pay(LINK, '500000'), /insufficient balance/); assert.equal(d.ledger.spent(), 0);
  for (const answer of ['drop', 'crash']) { const u = setup({ answer }); await assert.rejects(u.service.pay(LINK, '500000'), { code: 'unknown' }); assert.equal(u.ledger.spent(), 500000); await assert.rejects(u.service.pay(LINK, '500000'), { code: 'in_progress' }); assert.equal(u.seen.payments.length, 1); }
});
test('stops at the total budget', async () => { const s = setup({}, { MAX_TOTAL: '400000' }); await assert.rejects(s.service.pay(LINK, '500000'), { code: 'budget' }); assert.equal(s.seen.urls.length, 0); });
test('MCP: handshake, list, check, pay, errors', async () => {
  const { service } = setup(); const call = (method, params) => handleRpc(service, { jsonrpc: '2.0', id: 1, method, params });
  assert.equal((await call('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  assert.equal(await handleRpc(service, { jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal((await call('tools/list')).result.tools.length, 3);
  const q = (await call('tools/call', { name: 'check_checkout', arguments: { link: LINK } })).result.structuredContent;
  assert.match((await call('tools/call', { name: 'pay_checkout', arguments: { link: LINK, amount: q.amount } })).result.content[0].text, /paid \$0\.50/);
  assert.equal((await call('tools/call', { name: 'pay_checkout', arguments: { link: 'x', amount: '1' } })).result.isError, true);
});
