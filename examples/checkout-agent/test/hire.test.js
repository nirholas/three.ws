import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { Book } from '../src/book.js';
import { cleanDesign, designTrophy } from '../src/design.js';
import { handleRpc } from '../src/mcp.js';
import { makeService, makerKey } from '../src/service.js';

const KEY = generatePrivateKey();
const MAKER = privateKeyToAccount(makerKey(KEY)).address;
const DESIGN = { title: 'Wrist Payout', engraving: 'First payout from a watch', topper: 'watch', metal: 'silver', accent: '#00AA88', tiers: 2, note: 'Nice one!' };
// The same SQL the Durable Object runs, on Node's built-in SQLite.
function sql() {
  const db = new DatabaseSync(':memory:');
  return { exec: (q, ...a) => { const s = db.prepare(q); if (/^\s*SELECT|RETURNING/i.test(q)) { const rows = s.all(...a); return { toArray: () => rows }; } s.run(...a); return { toArray: () => [] }; } };
}
function setup({ replies = [JSON.stringify(DESIGN)], logs = [] } = {}) {
  const book = new Book(sql()); const chain = { block: 1000, logs }; const asked = []; let n = 0;
  const fetcher = async (_url, init) => {
    const { method, params } = JSON.parse(init.body); asked.push({ method, params });
    if (method === 'eth_blockNumber') return Response.json({ result: `0x${chain.block.toString(16)}` });
    const [{ fromBlock, toBlock }] = params;
    return Response.json({ result: chain.logs.filter((l) => l.block >= Number(fromBlock) && l.block <= Number(toBlock)).map((l) => ({ data: `0x${l.amount.toString(16)}`, transactionHash: l.tx, logIndex: '0x1' })) });
  };
  const ai = { calls: 0, run: async () => { ai.calls++; const r = replies[Math.min(n++, replies.length - 1)]; if (r instanceof Error) throw r; return { response: r }; } };
  const service = makeService({ MAX_PER_CHECKOUT: '1000000', MAX_TOTAL: '5000000', JOB_PRICE: '500000', BUYER_PRIVATE_KEY: KEY, AI: ai }, book, fetcher);
  return { book, chain, asked, ai, service, ready: (id) => book.sql.exec('UPDATE jobs SET touched = 0 WHERE id = ?', id) };
}
const tx = (n) => `0x${String(n).padStart(64, '0')}`;

test('a payout of the exact amount starts the job and delivers it once', async () => {
  const s = setup(); const job = await s.service.hire('  first payout\n from a watch ');
  assert.deepEqual([job.status, job.display, job.payTo, job.brief], ['waiting', '$0.51', MAKER, 'first payout from a watch']);
  assert.equal((await s.service.job(job.id)).status, 'waiting');
  s.chain.block = 1010; s.chain.logs.push({ block: 1005, amount: 510001, tx: tx(1) }, { block: 1006, amount: 510000, tx: tx(2) }); s.ready(job.id);
  const done = await s.service.job(job.id);
  assert.deepEqual([done.status, done.transaction, done.design.topper, done.design.accent], ['delivered', tx(2), 'watch', '#00aa88']);
  await s.service.job(job.id); assert.equal(s.ai.calls, 1);
});
test('jobs get different prices, and one payout pays one job', async () => {
  const s = setup(); const a = await s.service.hire('first'); const b = await s.service.hire('second');
  assert.deepEqual([a.display, b.display], ['$0.51', '$0.52']);
  s.chain.logs.push({ block: 1000, amount: 520000, tx: tx(3) });
  assert.equal((await s.service.job(a.id)).status, 'waiting'); assert.equal((await s.service.job(b.id)).status, 'delivered');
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
test('a failing model is retried, then replaced by the standard trophy', async () => {
  const s = setup({ replies: [new Error('busy'), 'not json', '{"topper":"bomb"}'] }); const j = await s.service.hire('anything'); s.chain.logs.push({ block: 1000, amount: 510000, tx: tx(6) });
  for (const status of ['paid', 'paid', 'paid', 'delivered']) assert.equal((await s.service.job(j.id)).status, status);
  const d = (await s.service.job(j.id)).design; assert.equal(d.standard, true); assert.equal(d.engraving, 'anything');
});
test('two callers never both do the work', () => {
  const b = new Book(sql()); b.openJob('a', 'x', 500000, 1); b.paid('a', tx(7), 'k'); assert.equal(b.claim('a'), 1); assert.equal(b.claim('a'), 0); assert.equal(b.claim('a', Date.now() + 61_000), 2);
});
test('designs are limited to safe values', async () => {
  const d = cleanDesign({ title: 'A‮B\u0000 '.repeat(20), topper: 'cup', metal: 'uranium', accent: 'url(x)', tiers: 99, engraving: 'x'.repeat(999) });
  assert.ok(d.title.length <= 28 && !/[‮\u0000]/.test(d.title)); assert.deepEqual([d.metal, d.accent, d.tiers, d.engraving.length], ['gold', '#3a6ff7', 3, 60]);
  assert.equal((await designTrophy({ run: async () => ({ response: DESIGN }) }, 'x')).title, 'Wrist Payout');
});
test('bad requests are refused', async () => {
  const s = setup(); for (const b of ['', 'ab', 'x'.repeat(201), null]) await assert.rejects(s.service.hire(b), { code: 'brief' }); for (const i of ['', 'job_x', '../x', undefined]) await assert.rejects(s.service.job(i), { code: 'no_job' });
});
test('MCP: hire, then follow the job to its link', async () => {
  const s = setup(); const call = async (name, args) => (await handleRpc(s.service, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, 'https://demo.test')).result;
  const j = (await call('hire_agent', { brief: 'best agent' })); assert.match(j.content[0].text, /exactly \$0\.51 in USDC on Base/);
  s.chain.logs.push({ block: 1000, amount: 510000, tx: tx(8) });
  assert.match((await call('job_status', { id: j.structuredContent.id })).content[0].text, /ready: https:\/\/demo\.test\/hire\?job=job_/);
});
