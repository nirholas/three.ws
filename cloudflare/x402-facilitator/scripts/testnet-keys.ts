/**
 * Create throwaway TESTNET keys for local `wrangler dev --env testnet` runs.
 *
 *   node scripts/testnet-keys.ts [dir]     (default dir: ~/.x402-testnet-keys)
 *
 * Writes two files with mode 600, outside the repository:
 *   facilitator.env  FACILITATOR_PRIVATE_KEY for the Worker (pass with --env-file)
 *   buyer.env        BUYER_PRIVATE_KEY for scripts/testnet-e2e.ts
 *
 * Keys are never printed: only the public addresses, which you fund from the
 * Base Sepolia faucets. Existing files are kept, so rerunning just shows the
 * addresses again. Never reuse these keys on mainnet.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const dir = process.argv[2] ?? join(homedir(), '.x402-testnet-keys');
mkdirSync(dir, { recursive: true, mode: 0o700 });

function ensureKey(file: string, variable: string): `0x${string}` {
  const path = join(dir, file);
  if (existsSync(path)) {
    const match = readFileSync(path, 'utf8').match(new RegExp(`^${variable}=(0x[0-9a-fA-F]{64})$`, 'm'));
    if (!match) throw new Error(`${path} exists but has no ${variable}; move it aside and rerun`);
    return match[1] as `0x${string}`;
  }
  const key = generatePrivateKey();
  writeFileSync(path, `# Throwaway TESTNET key. Never fund on mainnet.\n${variable}=${key}\n`, { mode: 0o600 });
  return key;
}

const facilitator = privateKeyToAccount(ensureKey('facilitator.env', 'FACILITATOR_PRIVATE_KEY'));
const buyer = privateKeyToAccount(ensureKey('buyer.env', 'BUYER_PRIVATE_KEY'));

console.log(`Keys in ${dir} (mode 600, not printed).`);
console.log(`Facilitator signer: ${facilitator.address}  needs Base Sepolia ETH (pays settlement and sponsored-approval gas)`);
console.log(`Test buyer:         ${buyer.address}  needs Base Sepolia USDC (no ETH: the Permit2 test relies on sponsored gas)`);
