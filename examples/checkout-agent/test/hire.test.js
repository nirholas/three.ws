import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { Book } from '../src/book.js';
import { cleanDesign, designTrophy } from '../src/design.js';
import { handleRpc } from '../src/mcp.js';
import { makeService, makerKey } from '../src/service.js';
import { SELLER, findModel, produce } from '../src/studio.js';
import { USDC } from '../src/checkout.js';

const KEY = generatePrivateKey();
const MAKER = privateKeyToAccount(makerKey({ BUYER_PRIVATE_KEY: KEY })).address;
const GLB = new Uint8Array(1_500_000).fill(7); GLB.set([0x67, 0x6c, 0x54, 0x46]);
const ART = Buffer.alloc(2_000, 1).toString('base64');
const IDEA = { title: 'Coin Bot', object: 'A small ceramic robot holding a gold coin.', note: 'A cheerful one!' };
const ORIGIN = 'https://demo.test';
const DESIGN = { title: 'Wrist Payout', engraving: 'First payout from a watch', topper: 'watch', metal: 'silver', accent: '#00AA88', tiers: 2, note: 'Nice one!' };
// The same SQL the Durable Object runs, on Node's built-in SQLite.
function sql() {
  const db = new DatabaseSync(':memory:');
  const bind = (v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v);
  return { exec: (q, ...args) => { const a = args.map(bind); const s = db.prepare(q); if (/^\s*SELECT|RETURNING/i.test(q)) { const rows = s.all(...a); return { toArray: () => rows }; } s.run(...a); return { toArray: () => [] }; } };
}
function setup({ seller = 'ok', terms = {}, logs = [], maxRange = Infinity } = {}) {
  const book = new Book(sql()); const chain = { block: 1000, logs }; const asked = []; const paid = [];
  const ai = { calls: [], run: async (model) => { ai.calls.push(model); if (/flux/.test(model)) return { image: ART }; return { response: ai.calls.filter((m) => /llama/.test(m)).length === 1 && !ai.trophy ? JSON.stringify(IDEA) : DESIGN }; } };
  const fetcher = async (url, init) => {
    if (url === SELLER.url) {
      const signature = init.headers['PAYMENT-SIGNATURE'];
      if (!signature) return new Response('{}', { status: 402, headers: { 'payment-required': Buffer.from(JSON.stringify({ x402Version: 2, resource: { url }, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '150000', asset: USDC, payTo: SELLER.payTo, maxTimeoutSeconds: 300, extra: { name: 'USD Coin', version: '2' }, ...terms }] })).toString('base64') } });
      paid.push({ body: JSON.parse(init.body), payment: JSON.parse(Buffer.from(signature, 'base64')) });
      if (seller === 'drop') throw new Error('timeout');
      const ok = seller !== 'fail';
      return new Response(JSON.stringify(ok ? { ok: true, data: { thumbnail: 'https://cdn.test/t.png', mesh: { glb_url: 'https://cdn.test/m.glb' } } } : { ok: false }), { status: ok ? 200 : 500, headers: ok ? { 'payment-response': Buffer.from(JSON.stringify({ success: true, transaction: tx(99), network: 'eip155:8453' })).toString('base64') } : {} });
    }
    if (url === 'https://cdn.test/m.glb') return new Response(GLB);
    const { method, params } = JSON.parse(init.body); asked.push({ method, params });
    if (method === 'eth_blockNumber') return Response.json({ result: `0x${chain.block.toString(16)}` });
    const [{ fromBlock, toBlock }] = params;
    if (Number(toBlock) - Number(fromBlock) > maxRange) return Response.json({ error: { message: 'range too long' } });
    return Response.json({ result: chain.logs.filter((l) => l.block >= Number(fromBlock) && l.block <= Number(toBlock)).map((l) => ({ data: `0x${l.amount.toString(16)}`, transactionHash: l.tx, logIndex: '0x1' })) });
  };
  const env = { MAX_PER_CHECKOUT: '1000000', MAX_TOTAL: '5000000', JOB_PRICE: '500000', BUYER_PRIVATE_KEY: KEY, AI: ai };
  const run = (id) => produce({ book, env, id, origin: ORIGIN, makerKey: makerKey(env), fetcher });
  book.start = async (id) => { if (book.claim(id)) await run(id); };
  return { book, chain, asked, ai, paid, run, service: makeService(env, book, fetcher, ORIGIN), ready: (id) => book.sql.exec('UPDATE jobs SET touched = 0 WHERE id = ?', id) };
}
const tx = (n) => `0x${String(n).padStart(64, '0')}`;

test('a payout of the exact amount starts the job and delivers it once', async () => {
  const s = setup(); const job = await s.service.hire('  first payout\n from a watch ');
  assert.deepEqual([job.status, job.display, job.payTo, job.brief], ['waiting', '$0.51', MAKER, 'first payout from a watch']);
  assert.equal((await s.service.job(job.id)).status, 'waiting');
  s.chain.block = 1010; s.chain.logs.push({ block: 1005, amount: 510001, tx: tx(1) }, { block: 1006, amount: 510000, tx: tx(2) }); s.ready(job.id);
  const done = await s.service.job(job.id);
  assert.deepEqual([done.status, done.transaction, done.idea.title, done.design], ['delivered', tx(2), 'Coin Bot', null]);
  assert.deepEqual(done.purchase, { seller: 'freeq.one', amount: '150000', display: '$0.15', transaction: tx(99) });
  assert.deepEqual(s.paid[0].body, { image_url: `${ORIGIN}${done.art}` });
  const { authorization } = s.paid[0].payment.payload; assert.deepEqual([authorization.from, authorization.to, authorization.value], [MAKER, SELLER.payTo, '150000']);
  assert.deepEqual(Buffer.from(s.service.file(job.id, 'model')), Buffer.from(GLB));
  await s.service.job(job.id); assert.equal(s.paid.length, 1);
});
test('jobs get different prices, and one payout pays one job', async () => {
  const s = setup(); const a = await s.service.hire('first'); const b = await s.service.hire('second');
  assert.deepEqual([a.display, b.display], ['$0.51', '$0.52']);
  s.chain.logs.push({ block: 1000, amount: 520000, tx: tx(3) });
  assert.equal((await s.service.job(a.id)).status, 'waiting'); assert.equal((await s.service.job(b.id)).status, 'delivered');
});
test('finds a fresh payment when nodes refuse long searches', async () => {
  const s = setup({ maxRange: 100 }); const j = await s.service.hire('short range'); s.chain.block = 3_000; s.chain.logs.push({ block: 2_980, amount: 510000, tx: tx(12) });
  assert.equal((await s.service.job(j.id)).status, 'delivered');
});
test('a payment sent before the job does not count', async () => {
  const s = setup({ logs: [{ block: 999, amount: 510000, tx: tx(4) }] }); const j = await s.service.hire('late'); assert.equal((await s.service.job(j.id)).status, 'waiting');
});
test('finds a payment after a long wait, and ignores rapid checks', async () => {
  const s = setup(); const j = await s.service.hire('slow payer'); s.chain.block = 21_000; s.chain.logs.push({ block: 20_500, amount: 510000, tx: tx(5) });
  for (let i = 0; i < 20; i++) await s.service.job(j.id);
  assert.equal(s.asked.filter((a) => a.method === 'eth_getLogs').length, 1);
  for (let i = 0; i < 3; i++) { s.ready(j.id); await s.service.job(j.id); }
  assert.equal((await s.service.job(j.id)).status, 'delivered');
});
const payAndRun = async (options) => { const s = setup(options); const j = await s.service.hire('anything'); s.chain.logs.push({ block: 1000, amount: 510000, tx: tx(6) }); return { ...s, done: await s.service.job(j.id) }; };
test('the customer still gets a trophy when the 3D seller fails, and it is paid at most once', async () => {
  for (const seller of ['fail', 'drop']) { const s = await payAndRun({ seller }); assert.deepEqual([s.done.status, s.done.model, s.done.design.topper, s.paid.length], ['delivered', null, 'watch', 1]); }
});
test('the maker refuses to pay a seller that changes its terms', async () => {
  for (const terms of [{ amount: '150001' }, { payTo: MAKER }, { asset: MAKER }, { network: 'eip155:1' }, { extra: { name: 'USD Coin', version: '2', assetTransferMethod: 'permit2' } }]) { const s = await payAndRun({ terms }); assert.equal(s.paid.length, 0); assert.equal(s.done.status, 'delivered'); assert.ok(s.done.design); }
});
test('a run that crashed around the payment never pays again', async () => {
  for (const stage of ['hiring', 'modeling']) { const s = setup(); s.book.openJob('a', 'x', 500000, 1); s.book.paid('a', tx(7), 'k'); s.book.claim('a'); s.book.stage('a', stage); await s.run('a'); assert.equal(s.paid.length, 0); assert.equal(s.book.job('a').status, 'delivered'); }
});
test('finds the model in different reply shapes', () => {
  const url = 'https://x.test/a.glb';
  for (const r of [{ data: { glb: url } }, JSON.stringify({ structuredContent: { data: { files: ['https://x.test/t.png', url] } } }), { content: [{ type: 'text', text: JSON.stringify({ u: `${url}?sig=1` }) }] }, { model_page: 'https://x.test/view', out: url }]) assert.match(findModel(r).url, /a\.glb/);
  assert.equal(findModel({ data: 'data:model/gltf-binary;base64,Z2xURgIAAAA=' }).data, 'Z2xURgIAAAA='); assert.equal(findModel({ ok: false, error: 'no' }), null);
});
test('two callers never both do the work', () => {
  const b = new Book(sql()); b.openJob('a', 'x', 500000, 1); b.paid('a', tx(7), 'k'); assert.equal(b.claim('a'), 1); assert.equal(b.claim('a'), 0); assert.equal(b.claim('a', Date.now() + 301_000), 2);
});
test('designs are limited to safe values', async () => {
  const d = cleanDesign({ title: 'A‮B\u0000 '.repeat(20), topper: 'cup', metal: 'uranium', accent: 'url(x)', tiers: 99, engraving: 'x'.repeat(999) });
  assert.ok(d.title.length <= 28 && !/[‮\u0000]/.test(d.title)); assert.deepEqual([d.metal, d.accent, d.tiers, d.engraving.length], ['gold', '#3a6ff7', 3, 60]);
  assert.equal((await designTrophy({ run: async () => ({ response: DESIGN }) }, 'x')).title, 'Wrist Payout');
});
test('the maker can have its own key', () => { assert.equal(makerKey({ BUYER_PRIVATE_KEY: KEY, MAKER_PRIVATE_KEY: '0x01' }), '0x01'); });
test('bad requests are refused', async () => {
  const s = setup(); for (const b of ['', 'ab', 'x'.repeat(201), null]) await assert.rejects(s.service.hire(b), { code: 'brief' }); for (const i of ['', 'job_x', '../x', undefined]) await assert.rejects(s.service.job(i), { code: 'no_job' });
});
test('MCP: hire, then follow the job to its link', async () => {
  const s = setup(); const call = async (name, args) => (await handleRpc(s.service, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, 'https://demo.test')).result;
  const j = (await call('hire_agent', { brief: 'best agent' })); assert.match(j.content[0].text, /exactly \$0\.51 in USDC on Base/);
  s.chain.logs.push({ block: 1000, amount: 510000, tx: tx(8) });
  assert.match((await call('job_status', { id: j.structuredContent.id })).content[0].text, /ready: https:\/\/demo\.test\/hire\?job=job_/);
});
