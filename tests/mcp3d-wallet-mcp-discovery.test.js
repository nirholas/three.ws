/**
 * The 3D Studio MCP tools three.ws lists in Coinbase Wallet MCP
 * (api/_mcp3d/wallet-mcp-listing.js) must each be discoverable and payable on
 * their own. For every listed paid tool, the 402 an unpaid tools/call gets:
 *
 *   - carries a v2 `bazaar` MCP entry for THAT tool, whose inputSchema is the
 *     catalog's own schema and whose info validates against its own schema and
 *     against the @x402/extensions spec checks (what CDP runs before cataloging);
 *   - offers `exact` on Base (eip155:8453) with Base USDC and the EIP-3009
 *     domain (name, version) in `extra`, the scheme Wallet MCP tries first;
 *   - keeps the Solana accept, first, where it always was.
 *
 * The listed free tools (job polling, the animation library) answer with no
 * credentials and no payment: a paying agent must never be charged to poll.
 */
import { describe, it, expect, vi } from 'vitest';
import { Readable } from 'node:stream';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { validateDiscoveryExtension, validateDiscoveryExtensionSpec } from '@x402/extensions';

process.env.PUBLIC_APP_ORIGIN = 'https://three.ws';
process.env.X402_PAY_TO_BASE ||= '0x0000000000000000000000000000000000000001';
process.env.X402_ASSET_ADDRESS_BASE ||= '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
// Synthetic Solana pay-to and fee payer (no real account); the external
// facilitator default makes the Solana rail settleable, so it is advertised.
process.env.X402_PAY_TO_SOLANA ||= 'THREEsynthetic1111111111111111111111111111';
process.env.X402_FEE_PAYER_SOLANA ||= 'THREEsyntheticFeePayer111111111111111111111';

vi.mock('../api/_lib/auth.js', () => ({
	extractBearer: () => null,
	authenticateBearer: vi.fn(async () => null),
}));

const rateLimitOk = async () => ({ success: true, reset: Date.now() + 1000 });
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		mcpIp: vi.fn(rateLimitOk),
		mcpUser: vi.fn(rateLimitOk),
		mcp3dGenerate: vi.fn(rateLimitOk),
		mcp3dStatus: vi.fn(rateLimitOk),
		mcpInspect: vi.fn(rateLimitOk),
		mcpOptimize: vi.fn(rateLimitOk),
	},
	clientIp: vi.fn(() => '203.0.113.9'),
}));

vi.mock('../api/_lib/usage.js', () => ({
	recordEvent: vi.fn(),
	logger: () => ({ info: () => {}, warn: () => {}, error: () => {} }),
}));
vi.mock('../api/_providers/replicate.js', () => ({
	createRegenProvider: vi.fn(() => ({
		submit: vi.fn(async () => ({ extJobId: 'pred_123', eta: 45 })),
		status: vi.fn(async () => ({ status: 'running' })),
	})),
}));
vi.mock('../api/_mcp3d/text-to-image.js', () => ({
	textToImage: vi.fn(async () => ({ imageUrl: 'https://img.test/a.png', model: 'flux' })),
}));

const { default: handler } = await import('../api/mcp-3d.js');
const { TOOL_CATALOG } = await import('../api/_mcp3d/catalog.js');
const { studioX402Amount, PUBLIC_FREE_TOOLS } = await import('../api/_mcp3d/pricing.js');
const { WALLET_MCP_PAID_TOOLS, WALLET_MCP_FREE_TOOLS } = await import(
	'../api/_mcp3d/wallet-mcp-listing.js'
);
const { STUDIO_TOOL_EXAMPLES } = await import('../api/_mcp3d/tool-discovery.js');

const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const catalogByName = Object.fromEntries(TOOL_CATALOG.map((t) => [t.name, t]));

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(name, value) {
			this.headers[String(name).toLowerCase()] = value;
		},
		end(body) {
			this.body = body ?? null;
		},
	};
}

function makeReq(body) {
	const payload = body == null ? '' : JSON.stringify(body);
	const req = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
	req.method = 'POST';
	req.url = '/api/mcp-3d';
	req.headers = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' };
	return req;
}

const call = (name, args, id = 1) => ({
	jsonrpc: '2.0',
	id,
	method: 'tools/call',
	params: { name, arguments: args },
});

async function post(body) {
	const res = makeRes();
	await handler(makeReq(body), res);
	return res;
}

describe('Wallet MCP listing: every listed paid tool has its own discovery entry', () => {
	it('lists only tools the catalog serves and prices', () => {
		for (const name of WALLET_MCP_PAID_TOOLS) {
			expect(catalogByName[name], name).toBeTruthy();
			expect(studioX402Amount(name, STUDIO_TOOL_EXAMPLES[name]), name).not.toBeNull();
		}
		for (const name of WALLET_MCP_FREE_TOOLS) {
			expect(catalogByName[name], name).toBeTruthy();
			expect(PUBLIC_FREE_TOOLS.has(name), name).toBe(true);
		}
	});

	for (const name of WALLET_MCP_PAID_TOOLS) {
		it(`${name}: 402 carries a bazaar MCP entry built from the catalog schema`, async () => {
			const res = await post(call(name, STUDIO_TOOL_EXAMPLES[name]));
			expect(res.statusCode).toBe(402);
			const envelope = JSON.parse(res.body);
			const bazaar = envelope.extensions.bazaar;

			expect(bazaar.discoverable).toBe(true);
			expect(bazaar.info.input.type).toBe('mcp');
			expect(bazaar.info.input.toolName).toBe(name);
			expect(bazaar.info.input.transport).toBe('streamable-http');
			expect(bazaar.info.input.inputSchema).toEqual(catalogByName[name].inputSchema);
			expect(bazaar.info.input.example).toEqual(STUDIO_TOOL_EXAMPLES[name]);
			expect(bazaar.info.output?.example).toBeTruthy();

			const validate = ajv.compile(bazaar.schema);
			expect(validate(bazaar.info), JSON.stringify(validate.errors)).toBe(true);
			expect(validateDiscoveryExtension(bazaar)).toEqual({ valid: true });
			expect(validateDiscoveryExtensionSpec(bazaar).valid).toBe(true);

			// The resource stays the endpoint; the tool is the catalog key.
			expect(envelope.resource.url).toBe('https://three.ws/api/mcp-3d');
			expect(envelope.resource.serviceName).toBe('three.ws 3D Studio MCP');
		});

		it(`${name}: offers exact on Base with Base USDC, Solana still first`, async () => {
			const args = STUDIO_TOOL_EXAMPLES[name];
			const res = await post(call(name, args));
			const { accepts } = JSON.parse(res.body);
			const price = studioX402Amount(name, args);

			const solanaIdx = accepts.findIndex((a) => String(a.network).startsWith('solana:'));
			const baseIdx = accepts.findIndex(
				(a) => a.scheme === 'exact' && a.network === 'eip155:8453' && a.asset === BASE_USDC,
			);
			expect(solanaIdx).toBe(0);
			expect(accepts[solanaIdx].asset).toBe(SOLANA_USDC);
			expect(baseIdx).toBeGreaterThan(solanaIdx);

			const base = accepts[baseIdx];
			expect(base.amount).toBe(price);
			expect(base.payTo).toBeTruthy();
			expect(base.maxTimeoutSeconds).toBeGreaterThan(0);
			expect(base.extra).toMatchObject({ name: 'USD Coin', version: '2' });
			expect(accepts[solanaIdx].amount).toBe(price);
		});

		it(`${name}: the PAYMENT-REQUIRED header mirror keeps the full MCP entry`, async () => {
			const res = await post(call(name, STUDIO_TOOL_EXAMPLES[name]));
			const header = res.headers['payment-required'];
			expect(header).toBeTruthy();
			const mirror = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
			expect(mirror.extensions.bazaar.info.input.toolName).toBe(name);
			expect(mirror.extensions.bazaar.info.input.inputSchema).toEqual(
				catalogByName[name].inputSchema,
			);
		});
	}

	it('never copies the caller arguments into the discovery entry', async () => {
		const prompt = 'my private prompt about a secret prototype 7731';
		const res = await post(call('text_to_3d', { prompt, tier: 'draft' }));
		expect(res.statusCode).toBe(402);
		expect(res.body).not.toContain('7731');
		const usdc = JSON.parse(res.body).accepts.filter(
			(a) => a.asset === BASE_USDC || a.asset === SOLANA_USDC,
		);
		expect(usdc.length).toBe(2);
		expect(usdc.every((a) => a.amount === '50000')).toBe(true);
	});

	it('an unknown tool keeps the endpoint-level HTTP entry, never an MCP row', async () => {
		const res = await post(call('no_such_tool', {}));
		expect(res.statusCode).toBe(402);
		const { bazaar } = JSON.parse(res.body).extensions;
		expect(bazaar.info.input.type).toBe('http');
	});

	it('a batch of two priced calls keeps the endpoint-level HTTP entry', async () => {
		const res = await post([
			call('text_to_3d', { prompt: 'a fox', tier: 'draft' }, 1),
			call('stylize_model', { mesh_url: 'https://x.test/a.glb' }, 2),
		]);
		expect(res.statusCode).toBe(402);
		const { bazaar } = JSON.parse(res.body).extensions;
		expect(bazaar.info.input.type).toBe('http');
	});
});

describe('Wallet MCP listing: free tools need no credentials and no payment', () => {
	for (const name of WALLET_MCP_FREE_TOOLS) {
		it(`${name} answers without a 402`, async () => {
			const args = name === 'generation_status' ? { job_id: 'pred_123' } : {};
			const res = await post(call(name, args));
			expect(res.statusCode).toBe(200);
			const out = JSON.parse(res.body);
			expect(out.jsonrpc).toBe('2.0');
			expect(out.id).toBe(1);
		});
	}

	it('a free tool batched with a priced one is still charged', async () => {
		const res = await post([
			call('generation_status', { job_id: 'pred_123' }, 1),
			call('auto_rig_model', { glb_url: 'https://x.test/a.glb' }, 2),
		]);
		expect(res.statusCode).toBe(402);
	});

	it('an unpriced account tool is not opened up by the free list', async () => {
		const res = await post(call('save_avatar', { glb_url: 'https://x.test/a.glb', name: 'x' }));
		expect(res.statusCode).toBe(402);
	});
});
