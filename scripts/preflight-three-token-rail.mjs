#!/usr/bin/env node
// Read-only preflight for the $THREE treasury receiver wallet.
//
//   npm run token:preflight -- --treasury <addr>
//
// Validates the candidate (base58, on-curve, not a program or burn sink), reads
// mainnet over the configured Solana RPC to confirm it is an ordinary
// system-owned account and to show any existing $THREE token account, and prints
// the exact config-only gcloud command that applies it. It never signs or sends.
// The treasury is the only platform receiver: holder rewards are a closed
// product, so there is no rewards wallet. Exit code 0 only when every check passes.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Connection, PublicKey } from '@solana/web3.js';
import {
	buildApplyCommand,
	classifyAccount,
	parseArgs,
	validateReceivers,
} from './lib/token-preflight.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(ROOT, '.env.local');
if (fs.existsSync(envFile)) {
	for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
		const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
		if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
	}
}

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.treasury) {
	console.log('Usage: npm run token:preflight -- --treasury <address>');
	process.exit(args.help ? 0 : 2);
}

const THREE_MINT = process.env.THREE_TOKEN_MINT || 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const rpcUrls = [process.env.SOLANA_RPC_URL, 'https://api.mainnet-beta.solana.com'].filter(Boolean);

async function withRpc(fn) {
	let lastErr;
	for (const url of rpcUrls) {
		try {
			return await fn(new Connection(url, 'confirmed'));
		} catch (e) {
			lastErr = e;
		}
	}
	throw lastErr;
}

const verdict = validateReceivers(args);
let failed = !verdict.ok;
for (const e of verdict.errors) console.log(`FAIL  ${e}`);

for (const [role, v] of [['treasury', verdict.treasury]]) {
	if (!v.pubkey) continue;
	try {
		const { info, tokens } = await withRpc(async (conn) => {
			const pk = new PublicKey(v.pubkey);
			const acc = await conn.getAccountInfo(pk);
			const parsed = await conn.getParsedTokenAccountsByOwner(pk, { mint: new PublicKey(THREE_MINT) });
			return {
				info: acc && { owner: acc.owner.toBase58(), executable: acc.executable, lamports: acc.lamports },
				tokens: parsed.value.map((t) => t.account.data.parsed.info.tokenAmount.uiAmountString),
			};
		});
		const c = classifyAccount(info);
		console.log(`${c.ok ? 'OK   ' : 'FAIL '} ${role} ${v.pubkey}: ${c.note}`);
		console.log(`      $THREE token account: ${tokens.length ? `${tokens.join(', ')} $THREE held` : 'none yet (the buyer transaction creates it idempotently)'}`);
		if (!c.ok) failed = true;
	} catch (e) {
		console.log(`FAIL  ${role} ${v.pubkey}: mainnet read failed on every RPC (${e.message}). Set SOLANA_RPC_URL and rerun.`);
		failed = true;
	}
}

if (verdict.treasury.pubkey && !failed) {
	console.log('\nApply (config-only, pre-approved once the owner confirms the address):\n');
	console.log(`  ${buildApplyCommand({ treasury: verdict.treasury.pubkey })}\n`);
	console.log('Then verify: GET /api/healthz three_token_rail is ok, and a signed-in POST /api/token/quote returns the treasury destination.');
}
process.exit(failed ? 1 : 0);
