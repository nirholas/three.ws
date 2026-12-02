// Coverage guard for the real-funds agreement.
//
// Every route under api/ (outside api/_lib and api/cron) that decrypts a
// custodial key, or imports an api/_lib module that does, must either enforce
// the signed agreements (requireRealFundsAgreement, or currentSignatureFor in
// tool handlers that have no HTTP response) or be listed in EXEMPT below with
// the reason no path in it moves a user's real funds on request. A new money
// endpoint that forgets the gate fails here instead of shipping.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const API = join(ROOT, 'api');

const KEY_USE = /\b(recoverSolanaAgentKeypair|recoverAgentKey|loadAgentKeypairForUser|loadAgentForSigning)\b/;
// Engines a route arms and a cron later executes with a decrypted key: the
// route itself never touches the key, so it is matched by what it imports.
const ARMS_ENGINE = /['"][./]+_lib\/orders\.js['"]/;
const GATE = /\b(requireRealFundsAgreement|currentSignatureFor)\b/;

const EXEMPT = {
	'api/agents.js': 'creates agents and their empty wallets; no funds move',
	'api/genome/breed.js': 'provisions a fresh empty wallet for the child agent',
	'api/launcher/me.js': 'reads wallet balances only',
	'api/stage/index.js': 'ensures a wallet exists for a stage; no funds move',
	'api/user/wallet/index.js': 'creates the master wallet and reads balances; sends go through the gated send.js',
	'api/agent-memory.js': 'signs memory records with the agent key; no transfer',
	'api/agents/_id/_sub.js': 'config, reads, and message signing; no transfer',
	'api/agents/_id/brain.js': 'agent key signs a digest; anchor gas is paid by the platform validator key',
	'api/agents/alpha.js': 'read-only candidates and analysis',
	'api/_mcp/resources.js': 'read-only MCP resources: lists orders and intents and reads the latest wallet signature over RPC; never signs',
	'api/autopilot/activity.js': 'read-only activity feed',
	'api/cli/[action].js': 'CLI device-link sign-in and whoami; reads the x402 wallet address, balances and caps only',
	'api/avatars/fork.js': 'creates a fresh empty wallet for the fork; no funds move',
	'api/irl/world-lines.js': 'agent key signs a proof-of-presence message; no transfer',
	'api/labor/bid.js': 'bids move no money',
	'api/labor/tick.js': 'cron-only (requireCron)',
	'api/swarms/[id].js': 'read-only state and stream',
	'api/vaults/[id].js': 'pause, close and terms change vault status only and move no funds; resume is refused because vaults are a closed product. The vault-wallet.js import is computeVaultNav, a read',
	'api/trading/scan.js': 'read-only candidate preview; never loads a key',
	'api/user/wallet/history.js': 'read-only history',
	'api/_mcpagent/dispatch.js': 'only imports perps/service.js to compute hiddenTools (read-only); wires the catalog, never recovers a key or moves funds itself',
	'api/actions/agent-tip.js': 'builds an unsigned Blink transaction the caller own wallet signs; the agent is only the transfer recipient, never the signer',
	'api/creator-payouts.js': 'manages payout wallet registration and reads only; the actual transfer (sendFromAgentWallet/runDistribution in _lib/creator-payouts.js) runs from a cron, outside this route',
	'api/pump/launch-intents.js': 'confirm records the approval only; executeApprovedFundedLaunch (the custodial signer) runs from a separate approval executor, not this route',
	'api/agents/signer.js': 'chooses the signing mode and builds the owner-signed session grant and revoke; the platform key is never loaded here (the key-use text it matches lives only in comments of custody/signing.js) and nothing is sent',
	'api/agents/tokens/[action].js': 'launch prep and confirm build a create transaction the owner wallet signs, partial-signed only with a freshly generated mint keypair; the custodial launch lives in /api/pump/launch-agent. The only agent-wallet.js use is getSolanaAddressBalances, a read for the funnel beacon, and no custodial key is loaded',
	'api/tx/solana/[action].js': 'builds unsigned transfer and swap transactions that the caller own wallet signs and submits; no custodial key is loaded and the platform never signs (custody/signing.js only matches the detector through comments)',
	'api/skills/import.js': 'imports agent-pumpfun.js only for its RPC endpoint (solanaConnection) to fetch an Anchor IDL; never calls the unrelated signing export',
};

// Routes whose every money path runs through one api/_lib service that holds
// the gate itself, so REST and MCP share a single enforcement point. The test
// checks the named module really calls the gate.
const DELEGATED = {
	'api/_mcpagent/perps-tools.js': 'api/_lib/perps/service.js',
	'api/_mcpagent/lending-tools.js': 'api/_lib/lending/service.js',
	'api/_mcpagent/named-services-tools.js': 'api/_mcpagent/tools.js',
};

function walk(dir, out = []) {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) walk(full, out);
		else if (name.endsWith('.js')) out.push(full);
	}
	return out;
}

const all = walk(API);
const rel = (f) => relative(ROOT, f).split('\\').join('/');
const libKeyModules = new Set(
	all.filter((f) => rel(f).startsWith('api/_lib/') && KEY_USE.test(readFileSync(f, 'utf8'))).map((f) => resolve(f)),
);

function importsKeyModule(file, src) {
	for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)) {
		const target = resolve(dirname(file), m[1]);
		if (libKeyModules.has(target) || libKeyModules.has(`${target}.js`)) return true;
	}
	return false;
}

const routes = all.filter((f) => {
	const r = rel(f);
	return !r.startsWith('api/_lib/') && !r.startsWith('api/cron/');
});

const keyRoutes = routes
	.map((f) => ({ file: rel(f), src: readFileSync(f, 'utf8'), abs: f }))
	.filter(({ abs, src }) => KEY_USE.test(src) || ARMS_ENGINE.test(src) || importsKeyModule(abs, src));

describe('real-funds agreement coverage', () => {
	it('finds the custodial key routes it is guarding', () => {
		expect(keyRoutes.length).toBeGreaterThan(20);
		expect(keyRoutes.map((r) => r.file)).toContain('api/agents/solana-wallet.js');
	});

	it.each(keyRoutes.map((r) => [r.file, r]))('%s enforces the signed agreements or is exempt with a reason', (file, { src }) => {
		if (EXEMPT[file]) return;
		if (DELEGATED[file]) {
			const imported = [...src.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+)['"]/g)].map((m) => resolve(dirname(join(ROOT, file)), m[1]));
			expect(imported.includes(resolve(ROOT, DELEGATED[file])), `${file} no longer imports ${DELEGATED[file]}`).toBe(true);
			expect(GATE.test(readFileSync(join(ROOT, DELEGATED[file]), 'utf8')), `${DELEGATED[file]} no longer enforces the agreements`).toBe(true);
			return;
		}
		expect(GATE.test(src), `${file} uses a custodial key but never calls requireRealFundsAgreement. Gate its money paths, or add it to EXEMPT with the reason none move funds.`).toBe(true);
	});

	it('has no stale exemptions', () => {
		const keyFiles = new Set(keyRoutes.map((r) => r.file));
		for (const [file, reason] of Object.entries(EXEMPT)) {
			expect(existsSync(join(ROOT, file)), `${file} no longer exists`).toBe(true);
			expect(reason.length).toBeGreaterThan(8);
			expect(keyFiles.has(file), `${file} no longer touches a custodial key; drop the exemption`).toBe(true);
			expect(GATE.test(readFileSync(join(ROOT, file), 'utf8')), `${file} is gated now; drop the exemption`).toBe(false);
		}
	});
});
