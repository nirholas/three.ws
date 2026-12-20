#!/usr/bin/env node
// Wallet MCP key sign-in, prototype CLI. Not shipped; see README.md.
//
//   node prototypes/wallet-mcp-byok/cli.mjs --dry-run [--key-file <file>] [--project-id <uuid>]
//       Prints every request a sign-in sends, in order, with real signatures from
//       the key. Nothing leaves this machine. The server's replies it needs to
//       continue (the challenge, the tokens, the setup request) are built
//       locally in the shape the upstream client checks, and labelled as such.
//
//   node prototypes/wallet-mcp-byok/cli.mjs --live --key-file <file> [--project-id <uuid>]
//       Sends the sign-in to https://wallet-mcp.coinbase.com, completes the
//       sponsored smart-wallet setup and lists the tools. Owner-gated: only after
//       Coinbase says third parties may use this API.
//
// Without --dry-run or --live it prints the refusal and exits 2.
// --key-file is a mode-600 file holding one 0x private key (never commit it).

import { readFileSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
	DEFAULT_BASE,
	DELEGATION_PROXY,
	DELEGATION_VALIDATOR,
	LIVE_REFUSAL,
	SMART_WALLET_IMPLEMENTATIONS,
	eip7702SetupHashes,
	initializeCallData,
	liveTransport,
	ownerInfoEncoding,
	signIn,
	withSession,
} from './byok.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => {
	const i = args.indexOf(n);
	return i >= 0 ? args[i + 1] : undefined;
};

function loadKey(file) {
	if (!file) return { key: generatePrivateKey(), source: 'fresh key generated for this run (not saved)' };
	const mode = statSync(file).mode & 0o777;
	if (mode & 0o077) throw new Error(`${file} is readable by others (mode ${mode.toString(8)}); chmod 600 it first.`);
	const key = readFileSync(file, 'utf8').trim();
	if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${file} must hold one 0x-prefixed 32-byte private key.`);
	return { key, source: file };
}

function printRequest(n, req) {
	const shown = { ...req.headers };
	console.log(`\n[${n}] POST ${req.url}`);
	console.log(`    headers: ${JSON.stringify(shown)}`);
	console.log(`    body:    ${JSON.stringify(req.body, null, 2).replace(/\n/g, '\n             ')}`);
}

// Replies in the shape the upstream client checks before it signs, built from
// the key so every signature printed is real. They are not Coinbase's replies.
function localReplies(address, projectId) {
	const setupPayload = {
		chain: 'base',
		chainId: '8453',
		address,
		authorization: { chainId: '8453', address: DELEGATION_PROXY, nonce: '0' },
		setImplementation: {
			proxy: DELEGATION_PROXY,
			nonce: '0',
			currentImplementation: '0x0000000000000000000000000000000000000000',
			newImplementation: SMART_WALLET_IMPLEMENTATIONS[0],
			callData: initializeCallData(address),
			validator: DELEGATION_VALIDATOR,
			expiry: String(Math.floor(Date.now() / 1000) + 600),
		},
	};
	const hashes = eip7702SetupHashes(setupPayload, address);
	const host = new URL(DEFAULT_BASE).host;
	return [
		{
			challengeId: `chl_local_${randomUUID()}`,
			projectId,
			signingScheme: 'domain_separated_v1',
			message: `${host} wants you to sign in with your Ethereum account:\n${address}\n\nSign in to Coinbase Wallet MCP\n\nURI: ${DEFAULT_BASE}\nVersion: 1\nChain ID: 8453\nNonce: ${randomUUID().slice(0, 8)}\nIssued At: ${new Date().toISOString()}`,
			ownerInfo: { ownerAddresses: [address], encoded: ownerInfoEncoding(address) },
		},
		{
			access_token: '<access_token from /byok/verify>',
			expires_in: 3600,
			delegation: {
				signature_required: true,
				kind: 'eip7702_delegation',
				requestId: '<requestId from /byok/verify>',
				payload: setupPayload,
				hashes: Object.entries(hashes).map(([purpose, hash]) => ({ purpose, hash })),
				summary: { text: 'Set up this key as a Coinbase Smart Wallet on Base (sponsored).' },
			},
		},
		{ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '{"status":"<submit_signature result>"}' }] } },
		{ jsonrpc: '2.0', id: 2, result: { tools: [] } },
	];
}

function dryRunTransport(replies) {
	let n = 0;
	return {
		async request(req) {
			printRequest(++n, req);
			return { text: JSON.stringify(replies.shift()), contentType: 'application/json' };
		},
	};
}

async function main() {
	const dryRun = flag('--dry-run');
	const live = flag('--live');
	if (!dryRun && !live) {
		console.error(LIVE_REFUSAL);
		console.error('Run with --dry-run to print the requests without sending them.');
		process.exit(2);
	}
	if (dryRun && live) throw new Error('Pass --dry-run or --live, not both.');
	const projectId = opt('--project-id');

	if (live) {
		console.error(`WARNING: ${LIVE_REFUSAL}`);
		if (!opt('--key-file')) throw new Error('--live needs --key-file with a fresh key made for this test.');
		const { key, source } = loadKey(opt('--key-file'));
		const account = privateKeyToAccount(key);
		console.log(`key: ${account.address} (${source})`);
		const transport = liveTransport();
		const session = await signIn({ account, projectId, transport });
		console.log(`signed in to project ${session.projectId}; setup request: ${session.delegation ? session.delegation.kind : 'none (already set up)'}`);
		const mcp = withSession(session, { account, transport });
		console.log('setup:', JSON.stringify(await mcp.completeSetup()));
		console.log('tools:', (await mcp.listTools()).map((t) => t.name).join(', '));
		return;
	}

	const { key, source } = loadKey(opt('--key-file'));
	const account = privateKeyToAccount(key);
	const pid = projectId || '<projectId from the challenge>';
	console.log('DRY RUN: nothing is sent. Every request a live sign-in sends, in order.');
	console.log(`key: ${account.address} (${source})`);
	console.log(`server: ${DEFAULT_BASE}`);
	console.log('Replies the next request depends on are built locally in the shape the upstream client checks; they are not Coinbase replies.');
	const replies = localReplies(account.address, projectId || randomUUID());
	const transport = dryRunTransport(replies);
	const session = await signIn({ account, projectId: projectId || undefined, transport });
	const mcp = withSession(session, { account, transport });
	await mcp.completeSetup();
	await mcp.listTools();
	console.log(`\nprojectId used for the login hash: ${projectId ? pid : `${session.projectId} (local stand-in; the real one comes from the challenge)`}`);
	console.log(`\n${LIVE_REFUSAL}`);
}

main().catch((err) => {
	console.error(`error: ${err.message}`);
	process.exit(1);
});
