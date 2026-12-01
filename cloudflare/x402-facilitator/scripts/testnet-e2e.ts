/**
 * End-to-end check of a running facilitator on TESTNET: build a real signed
 * x402 payment the way buyers do, POST it to /verify, and with --settle to
 * /settle, then confirm the token moved on chain.
 *
 *   npx wrangler dev --env testnet --env-file ~/.x402-testnet-keys/facilitator.env
 *   node scripts/testnet-e2e.ts --method eip3009            verify only
 *   node scripts/testnet-e2e.ts --method eip3009 --settle   verify, settle, check balances
 *   node scripts/testnet-e2e.ts --method permit2 --settle   Permit2 + sponsored approval (the USDs path)
 *
 * Options: --network base-sepolia|arbitrum-sepolia (default base-sepolia),
 * --amount <USDC decimal> (default 0.01), --pay-to <address> (default: the
 * facilitator's signer). FACILITATOR_URL defaults to http://127.0.0.1:8787.
 *
 * The buyer key is read from ~/.x402-testnet-keys/buyer.env (see
 * scripts/testnet-keys.ts) and never printed. Guards: only Sepolia chain ids
 * are accepted, and the facilitator must be on localhost unless
 * ALLOW_REMOTE_FACILITATOR=1.
 *
 * The permit2 method prices test USDC the way USDs is priced on mainnet: Permit2
 * transfer method, no EIP-712 name/version in `extra` (so the client skips
 * EIP-2612), and the erc20ApprovalGasSponsoring extension declared. A buyer
 * with no Permit2 allowance and no ETH then signs an approve transaction that
 * the facilitator funds and broadcasts before settling.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { x402Client } from '@x402/core/client';
import type { PaymentRequired, PaymentRequirements } from '@x402/core/types';
import { PERMIT2_ADDRESS, toClientEvmSigner } from '@x402/evm';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { declareErc20ApprovalGasSponsoringExtension } from '@x402/extensions';
import { createPublicClient, erc20Abi, formatEther, formatUnits, getAddress, http, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arbitrumSepolia, baseSepolia } from 'viem/chains';
import { USDC_ARBITRUM_SEPOLIA, USDC_BASE_SEPOLIA, requirementsExtra } from '../src/assets.ts';

const NETWORKS = {
  'base-sepolia': { chain: baseSepolia, asset: USDC_BASE_SEPOLIA, rpc: 'https://sepolia.base.org', explorer: 'https://sepolia.basescan.org/tx/' },
  'arbitrum-sepolia': { chain: arbitrumSepolia, asset: USDC_ARBITRUM_SEPOLIA, rpc: 'https://sepolia-rollup.arbitrum.io/rpc', explorer: 'https://sepolia.arbiscan.io/tx/' },
} as const;
const TESTNET_CHAIN_IDS = new Set([84532, 421614]);

const { values: args } = parseArgs({
  options: {
    method: { type: 'string', default: 'eip3009' },
    network: { type: 'string', default: 'base-sepolia' },
    amount: { type: 'string', default: '0.01' },
    'pay-to': { type: 'string' },
    settle: { type: 'boolean', default: false },
  },
});

function fail(message: string): never {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

const net = NETWORKS[args.network as keyof typeof NETWORKS] ?? fail(`--network must be one of ${Object.keys(NETWORKS).join(', ')}`);
if (!TESTNET_CHAIN_IDS.has(net.chain.id)) fail(`chain ${net.chain.id} is not a testnet`);
if (args.method !== 'eip3009' && args.method !== 'permit2') fail('--method must be eip3009 or permit2');

const facilitatorUrl = (process.env.FACILITATOR_URL ?? 'http://127.0.0.1:8787').replace(/\/+$/, '');
const host = new URL(facilitatorUrl).hostname;
if (!['127.0.0.1', 'localhost', '::1'].includes(host) && process.env.ALLOW_REMOTE_FACILITATOR !== '1') {
  fail(`facilitator ${host} is not local; set ALLOW_REMOTE_FACILITATOR=1 to test a deployed testnet Worker`);
}

const keyFile = join(homedir(), '.x402-testnet-keys', 'buyer.env');
const key = readFileSync(keyFile, 'utf8').match(/^BUYER_PRIVATE_KEY=(0x[0-9a-fA-F]{64})$/m)?.[1] as `0x${string}` | undefined;
if (!key) fail(`no BUYER_PRIVATE_KEY in ${keyFile}; run node scripts/testnet-keys.ts`);
const buyer = privateKeyToAccount(key);

async function getJson(path: string) {
  const res = await fetch(`${facilitatorUrl}${path}`);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
async function postJson(path: string, body: unknown) {
  const res = await fetch(`${facilitatorUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const info = await getJson('/');
const signer = info.body.signer as `0x${string}`;
const networks = info.body.networks as string[];
const caip2 = `eip155:${net.chain.id}`;
if (!networks.includes(caip2)) fail(`facilitator does not settle ${caip2} (it has ${networks.join(', ')})`);
if (networks.some((n) => n === 'eip155:42161' || n === 'eip155:8453')) fail('facilitator has a mainnet network enabled; refusing to test against it');

const payTo = getAddress(args['pay-to'] ?? signer);
const publicClient = createPublicClient({ chain: net.chain, transport: http(net.rpc) });
const token = net.asset.address;
const amount = parseUnits(args.amount, net.asset.decimals);

const balances = async () => {
  const [buyerToken, payToToken, buyerEth, signerEth, allowance] = await Promise.all([
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [buyer.address] }),
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [payTo] }),
    publicClient.getBalance({ address: buyer.address }),
    publicClient.getBalance({ address: signer }),
    publicClient.readContract({ address: token, abi: erc20Abi, functionName: 'allowance', args: [buyer.address, PERMIT2_ADDRESS] }),
  ]);
  return { buyerToken, payToToken, buyerEth, signerEth, allowance };
};
const fmt = (b: Awaited<ReturnType<typeof balances>>) =>
  `buyer ${formatUnits(b.buyerToken, 6)} USDC / ${formatEther(b.buyerEth)} ETH, payTo ${formatUnits(b.payToToken, 6)} USDC, ` +
  `signer ${formatEther(b.signerEth)} ETH, buyer Permit2 allowance ${formatUnits(b.allowance, 6)}`;

console.log(`Facilitator ${facilitatorUrl}  signer ${signer}`);
console.log(`Network ${caip2}  method ${args.method}  amount ${args.amount} USDC  buyer ${buyer.address}  payTo ${payTo}`);
const before = await balances();
console.log(`Before: ${fmt(before)}`);

const requirements: PaymentRequirements = {
  scheme: 'exact',
  network: caip2 as PaymentRequirements['network'],
  asset: token,
  amount: amount.toString(),
  payTo,
  maxTimeoutSeconds: 300,
  extra:
    args.method === 'permit2'
      ? { ...requirementsExtra({ ...net.asset, assetTransferMethod: 'permit2', eip2612PermitFunctional: false }) }
      : requirementsExtra(net.asset),
};
const paymentRequired: PaymentRequired = {
  x402Version: 2,
  resource: { url: 'http://127.0.0.1/testnet-e2e', description: 'facilitator testnet e2e', mimeType: 'application/json' },
  accepts: [requirements],
  ...(args.method === 'permit2' ? { extensions: { ...declareErc20ApprovalGasSponsoringExtension() } } : {}),
};

const client = new x402Client()
  .register(caip2 as PaymentRequirements['network'], new ExactEvmScheme(toClientEvmSigner(buyer, publicClient), { rpcUrl: net.rpc }))
  .setSpendControls({ allowedAssets: [{ network: caip2 as PaymentRequirements['network'], asset: token, maxAmountPerPayment: amount.toString() }] });
const paymentPayload = await client.createPaymentPayload(paymentRequired);
const sponsored = Object.keys(paymentPayload.extensions ?? {});
console.log(`Signed payload: ${Object.keys(paymentPayload.payload).join(', ')}${sponsored.length ? `; extensions: ${sponsored.join(', ')}` : ''}`);

const verify = await postJson('/verify', { x402Version: 2, paymentPayload, paymentRequirements: requirements });
console.log(`POST /verify -> HTTP ${verify.status} ${JSON.stringify(verify.body)}`);
if (!args.settle) process.exit(verify.body.isValid === true ? 0 : 2);
if (verify.body.isValid !== true) fail('verify did not pass; not settling');

const started = Date.now();
const settle = await postJson('/settle', { x402Version: 2, paymentPayload, paymentRequirements: requirements });
console.log(`POST /settle -> HTTP ${settle.status} in ${((Date.now() - started) / 1000).toFixed(1)}s ${JSON.stringify(settle.body)}`);
if (settle.body.success !== true) fail('settle did not succeed');
console.log(`Transaction: ${net.explorer}${settle.body.transaction as string}`);

const receipt = await publicClient.waitForTransactionReceipt({ hash: settle.body.transaction as `0x${string}` });
const after = await balances();
console.log(`After:  ${fmt(after)}`);
const paid = before.buyerToken - after.buyerToken;
const received = after.payToToken - before.payToToken;
if (receipt.status !== 'success') fail(`settlement transaction ${receipt.status}`);
if (paid !== amount || received !== amount) fail(`expected ${args.amount} USDC to move, buyer paid ${formatUnits(paid, 6)} and payTo received ${formatUnits(received, 6)}`);
console.log(`PASS: ${args.amount} USDC moved buyer -> payTo in block ${receipt.blockNumber}, signer spent ${formatEther(before.signerEth - after.signerEth)} ETH on gas`);
