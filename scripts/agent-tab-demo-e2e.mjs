// Run the /agent-tab browser test (tests/e2e/agent-tab-demo.spec.js) on a
// local stack: an anvil fork of Base Sepolia, server/index.mjs with Agent Tab
// configured, and Vite proxying /api to it. Fresh keys only, made here with
// generatePrivateKey() and forgotten when the run ends.
//
//   DATABASE_URL=<local Postgres> LOCAL_NEON_PROXY=<host:port> npm run test:agent-tab:e2e
//
// The database is a throwaway local Postgres behind the Neon HTTP proxy, with
// the schema and migrations applied, set up as in scripts/use-local-neon.mjs.
// The script refuses any non-local URL, then adds a test owner and the demo
// agent. Needs anvil (Foundry; ANVIL overrides the binary). Ports: ANVIL_PORT
// (8557), API_PORT (5557), WEB_PORT (15557). FORK_RPC picks the Base Sepolia
// RPC to fork (https://sepolia.base.org). Screenshots land in
// test-results/agent-tab (AGENT_TAB_E2E_SHOTS to move them).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, encodeAbiParameters, http, keccak256, pad, parseEther, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ANVIL_PORT = Number(process.env.ANVIL_PORT || 8557);
const API_PORT = Number(process.env.API_PORT || 5557);
const WEB_PORT = Number(process.env.WEB_PORT || 15557);
const FORK_RPC = process.env.FORK_RPC || 'https://sepolia.base.org';
const DATABASE_URL = process.env.DATABASE_URL || '';
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const RPC = `http://127.0.0.1:${ANVIL_PORT}`;
const FOUNDRY_ANVIL = join(homedir(), '.foundry/bin/anvil');
const ANVIL = process.env.ANVIL || (existsSync(FOUNDRY_ANVIL) ? FOUNDRY_ANVIL : 'anvil');

assert.ok(/@(127\.0\.0\.1|localhost)[:/]/.test(DATABASE_URL), 'DATABASE_URL must be a local, non-production Postgres (see scripts/use-local-neon.mjs)');

const children = [];
function start(name, cmd, args, env = {}) {
	const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
	const tail = [];
	const keep = (d) => {
		tail.push(String(d));
		if (tail.length > 40) tail.shift();
	};
	child.stdout.on('data', keep);
	child.stderr.on('data', keep);
	child.tail = () => tail.join('');
	children.push(child);
	child.on('exit', (code) => {
		if (code && !stopping) console.error(`${name} exited with ${code}\n${child.tail()}`);
	});
	return child;
}
let stopping = false;
function stopAll() {
	stopping = true;
	for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
}
process.on('exit', stopAll);
process.on('SIGINT', () => process.exit(130));

async function waitFor(label, fn, ms = 180_000) {
	const until = Date.now() + ms;
	let last;
	while (Date.now() < until) {
		try {
			if (await fn()) return;
		} catch (err) {
			last = err;
		}
		await new Promise((r) => setTimeout(r, 1_000));
	}
	throw new Error(`${label} did not come up: ${last?.message || 'timed out'}`);
}

function run(cmd, args, env = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
		let out = '';
		child.stdout.on('data', (d) => {
			out += d;
			process.stdout.write(d);
		});
		child.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} ${args.join(' ')} exited with ${code}`))));
	});
}

// 1. Chain: a fork of Base Sepolia with fresh, funded keys.
start('anvil', ANVIL, ['--fork-url', FORK_RPC, '--port', String(ANVIL_PORT), '--silent']);
const pub = createPublicClient({ transport: http(RPC) });
await waitFor('anvil', async () => (await pub.getChainId()) === 84532);
const operatorKey = generatePrivateKey();
const payerKey = generatePrivateKey();
const operator = privateKeyToAccount(operatorKey).address;
const treasury = privateKeyToAccount(generatePrivateKey()).address;
const ownerPayout = privateKeyToAccount(generatePrivateKey()).address;
await pub.request({ method: 'anvil_setBalance', params: [operator, toHex(parseEther('1'))] });
const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [privateKeyToAccount(payerKey).address, 9n]));
await pub.request({ method: 'anvil_setStorageAt', params: [USDC, slot, pad(toHex(5_000_000n), { size: 32 })] });
console.log(`fork of Base Sepolia at block ${await pub.getBlockNumber()}; payer ${privateKeyToAccount(payerKey).address} holds $5.00`);

// 2. Database: a test owner and the demo agent.
const neon = ['--import', './scripts/use-local-neon.mjs'];
const { sql } = await import('../api/_lib/db.js');
const [tables] = await sql`select to_regclass('agent_tabs') as tabs, to_regclass('agent_tab_charges') as charges`;
assert.ok(tables.tabs && tables.charges, 'the local database has no Agent Tab tables: apply api/_lib/migrations/20261218120000_agent_tabs.sql');
await sql`insert into users (email, is_test) values ('agent-tab-e2e-owner@example.invalid', true) on conflict (email) do nothing`;
const seeded = await run('node', [...neon, 'scripts/agent-tab-demo-agent.mjs', '--owner', 'agent-tab-e2e-owner@example.invalid', '--payout', ownerPayout]);
const agentId = /AGENT_TAB_DEMO_AGENT_ID=([0-9a-f-]{36})/.exec(seeded)?.[1];
assert.ok(agentId, 'the demo agent seed printed no id');

// 3. API and web servers. The avatar's decoders come from npm install's
// postinstall; a fresh worktree may not have run it.
if (!existsSync(join(ROOT, 'public/three/draco/gltf/draco_decoder.wasm'))) await run('node', ['scripts/copy-three-decoders.mjs']);
const server = start('server', 'node', [...neon, '--import', './tests/e2e/agent-tab-model-stand-in.mjs', 'server/index.mjs'], {
	PORT: String(API_PORT),
	AGENT_TAB_OPERATOR_KEY: operatorKey,
	AGENT_TAB_TREASURY: treasury,
	AGENT_TAB_CHAIN_ID: '84532',
	AGENT_TAB_RPC_URL: RPC,
	AGENT_TAB_DEMO_AGENT_ID: agentId,
	OPENROUTER_API_KEY: 'e2e-stand-in',
	CRON_SECRET: generatePrivateKey().slice(2, 34),
});
await waitFor('server', async () => (await (await fetch(`http://127.0.0.1:${API_PORT}/api/tab/config`)).json()).demo_agent_id === agentId);
start('vite', process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(WEB_PORT), '--strictPort'], { DEV_API_PROXY: `http://localhost:${API_PORT}`, VITE_NO_HMR: '1' });
await waitFor('vite', async () => (await fetch(`http://localhost:${WEB_PORT}/agent-tab`)).ok);

// 4. The browser test.
let code = 0;
try {
	await run('npx', ['playwright', 'test', '-c', 'playwright.agent-tab.config.js'], {
		AGENT_TAB_E2E_ORIGIN: `http://localhost:${WEB_PORT}`,
		AGENT_TAB_E2E_RPC: RPC,
		AGENT_TAB_E2E_PAYER_KEY: payerKey,
		AGENT_TAB_E2E_SHOTS: process.env.AGENT_TAB_E2E_SHOTS || join(ROOT, 'test-results/agent-tab'),
	});
} catch (err) {
	code = 1;
	console.error(String(err.message));
	console.error(`server log tail:\n${server.tail()}`);
}
stopAll();
process.exit(code);
