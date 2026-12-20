/**
 * The Coinbase Wallet MCP plugin draft (docs/partners/coinbase-wallet-mcp-plugin/
 * three-ws.md) and its listing (listing.md) must not drift from the code.
 *
 *   - The draft's frontmatter carries every field the upstream plugin spec
 *     (coinbase/agents skills/wallet-mcp/references/plugin-spec.md) requires,
 *     with valid enum values, and its body has the sections an `http-api`
 *     plugin needs, in the spec's canonical order.
 *   - Every tool either file names is a listed tool the 3D Studio catalog
 *     serves, at the price pricing.js charges for it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const { TOOL_CATALOG } = await import('../api/_mcp3d/catalog.js');
const { TOOL_PRICING, PUBLIC_FREE_TOOLS } = await import('../api/_mcp3d/pricing.js');
const { priceUsdcForTier } = await import('../api/_lib/forge-tiers.js');
const { WALLET_MCP_PAID_TOOLS, WALLET_MCP_FREE_TOOLS, WALLET_MCP_TOOLS, WALLET_MCP_ENDPOINT_PATH } =
	await import('../api/_mcp3d/wallet-mcp-listing.js');

const dir = new URL('../docs/partners/coinbase-wallet-mcp-plugin/', import.meta.url);
const draft = readFileSync(fileURLToPath(new URL('three-ws.md', dir)), 'utf8');
const listing = readFileSync(fileURLToPath(new URL('listing.md', dir)), 'utf8');

const fm = draft.match(/^---\n([\s\S]*?)\n---\n/);
const front = yaml.load(fm[1]);
const body = draft.slice(fm[0].length);

const catalogByName = Object.fromEntries(TOOL_CATALOG.map((t) => [t.name, t]));
const TIER_TOOLS = new Set(['text_to_3d', 'image_to_3d']);
const ENDPOINT = `https://three.ws${WALLET_MCP_ENDPOINT_PATH}`;

// Enum values from the plugin spec's frontmatter schema.
const INTEGRATIONS = ['cli-only', 'http-api', 'external-mcp', 'semantic-base-tool', 'hybrid'];
const SHELL = ['required', 'optional', 'none'];
const AUTH = ['none', 'api-key', 'siwe-jwt', 'oauth-on-install'];
const RISKS = ['liquidation', 'slippage', 'low-liquidity', 'pii', 'irreversible', 'local-exec'];
// The Base chain strings Wallet MCP supports (the only chains this plugin may name).
const BASE_CHAINS = ['base', 'base-sepolia'];
// Canonical body order for an http-api plugin (Detection, Installation, Auth
// and Commands do not apply: no external MCP, no CLI, auth none).
const HTTP_API_SECTIONS = [
	'Overview',
	'Surface Routing',
	'Endpoints',
	'Orchestration',
	'Submission',
	'Example Prompts',
	'Risks & Warnings',
	'Notes',
];

// Wallet MCP's own tools the draft routes through (coinbase/agents SKILL.md).
const WALLET_MCP_OWN_TOOLS = new Set([
	'get_wallets',
	'initiate_x402_request',
	'complete_x402_request',
	'get_request_status',
	'web_request',
	'send_calls',
]);
// Result and wire fields the draft quotes from the tools' answers.
const RESULT_FIELDS = new Set([
	'job_id',
	'glb_url',
	'viewer_url',
	'preview_url',
	'rate_limited',
	'retry_after',
	'maxPayment',
	'approvalUrl',
	'approveBy',
	'requestId',
]);

function expectedPriceCell(name) {
	if (PUBLIC_FREE_TOOLS.has(name)) return [/^free$/];
	if (TIER_TOOLS.has(name)) {
		return ['draft', 'standard', 'high'].map(
			(tier) => new RegExp(`\\$${priceUsdcForTier(tier).replace('.', '\\.')} ${tier}`),
		);
	}
	const usd = TOOL_PRICING[name].amount_usdc.toFixed(2).replace('.', '\\.');
	return [new RegExp(`^\\$${usd}${name === 'apply_animation' ? ' per clip' : ''}$`)];
}

// Rows of the first markdown table under `heading` whose first cell is a tool.
function toolRows(markdown, heading, priceColumn) {
	const start = markdown.search(new RegExp(`^${heading}$`, 'm'));
	expect(start, `${heading} present`).toBeGreaterThanOrEqual(0);
	const rest = markdown.slice(start + heading.length);
	const end = rest.search(/\n## /);
	const section = end === -1 ? rest : rest.slice(0, end);
	const rows = {};
	for (const line of section.split('\n')) {
		const cells = line.split('|').map((c) => c.trim());
		const m = cells[1]?.match(/^`([a-z0-9_]+)`$/);
		if (m) rows[m[1]] = cells[priceColumn];
	}
	return rows;
}

describe('plugin draft frontmatter follows the Wallet MCP plugin spec', () => {
	it('has every required field', () => {
		for (const field of ['title', 'description', 'tags', 'name', 'version', 'integration', 'chains']) {
			expect(front[field], field).toBeDefined();
		}
		expect(front.title).toMatch(/^.+ Plugin$/);
		expect(front.name).toBe('three-ws');
		expect(front.version).toMatch(/^\d+\.\d+\.\d+$/);
		expect(typeof front.description).toBe('string');
		expect(front.description).not.toContain('\n');
	});

	it('uses valid enum values and 3 to 5 lowercase tags', () => {
		expect(INTEGRATIONS).toContain(front.integration);
		expect(SHELL).toContain(front.requires.shell);
		expect(AUTH).toContain(front.auth);
		for (const r of front.risk) expect(RISKS).toContain(r);
		expect(front.tags.length).toBeGreaterThanOrEqual(3);
		expect(front.tags.length).toBeLessThanOrEqual(5);
		for (const t of front.tags) expect(t).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
	});

	it('targets only Base chain strings Wallet MCP supports', () => {
		expect(front.chains.length).toBeGreaterThan(0);
		for (const c of front.chains) expect(BASE_CHAINS).toContain(c);
	});

	it('declares an http-api plugin that fetches only three.ws', () => {
		expect(front.integration).toBe('http-api');
		expect(front.requires.allowlist).toEqual(['three.ws']);
		expect(front.requires.externalMcp).toBeNull();
		expect(front.requires.cliPackage).toBeNull();
		expect(front.requires.shell).toBe('none');
	});
});

// The text of one `## name` section (a heading at line start, not a mention).
function section(markdown, name) {
	const start = markdown.search(new RegExp(`^## ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
	if (start === -1) return '';
	const rest = markdown.slice(start + 1);
	const end = rest.search(/\n## /);
	return end === -1 ? rest : rest.slice(0, end);
}

describe('plugin draft body follows the spec', () => {
	const headings = [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());

	it('opens with the onboarding callout before the Overview', () => {
		const callout = body.indexOf('> [!IMPORTANT]');
		expect(callout).toBeGreaterThan(-1);
		expect(callout).toBeLessThan(body.search(/^## Overview$/m));
	});

	it('has exactly the http-api sections, in canonical order', () => {
		expect(headings).toEqual(HTTP_API_SECTIONS);
	});

	it('has Risks & Warnings because risk is non-empty, one bullet per risk tag', () => {
		expect(front.risk.length).toBeGreaterThan(0);
		const risks = section(body, 'Risks & Warnings');
		const label = { irreversible: 'Irreversible', pii: 'PII', slippage: 'Slippage', liquidation: 'Liquidation', 'low-liquidity': 'Low liquidity', 'local-exec': 'Local exec' };
		for (const tag of front.risk) expect(risks, tag).toContain(`- **${label[tag]}.**`);
	});

	it('names a concrete Wallet MCP submission tool', () => {
		const submission = section(body, 'Submission');
		expect(submission).toContain('initiate_x402_request');
	});

	it('has 2 to 4 example prompts', () => {
		const examples = section(body, 'Example Prompts');
		const prompts = examples.match(/^\*\*".+"/gm) || [];
		expect(prompts.length).toBeGreaterThanOrEqual(2);
		expect(prompts.length).toBeLessThanOrEqual(4);
	});

	it('points at the listed endpoint and the exact scheme on Base', () => {
		expect(body).toContain(ENDPOINT);
		expect(body).toContain('`exact`');
		expect(body).toContain('eip155:8453');
	});
});

describe('plugin draft and listing match the code', () => {
	it('the Endpoints table lists exactly the listed tools at their real prices', () => {
		const rows = toolRows(body, '## Endpoints', 4);
		expect(Object.keys(rows).sort()).toEqual([...WALLET_MCP_TOOLS].sort());
		for (const [name, cell] of Object.entries(rows)) {
			for (const re of expectedPriceCell(name)) expect(cell, name).toMatch(re);
		}
	});

	it('the listing table lists exactly the listed tools at their real prices', () => {
		const rows = toolRows(listing, '## Tools', 3);
		expect(Object.keys(rows).sort()).toEqual([...WALLET_MCP_TOOLS].sort());
		for (const [name, cell] of Object.entries(rows)) {
			const patterns = expectedPriceCell(name).map((re) => new RegExp(re.source.replace(/^\^|\$$/g, '')));
			for (const re of patterns) expect(cell, name).toMatch(re);
		}
	});

	it('every listed tool is in the catalog; paid ones are priced, free ones are public', () => {
		for (const name of WALLET_MCP_PAID_TOOLS) {
			expect(catalogByName[name], name).toBeTruthy();
			expect(TOOL_PRICING[name], name).toBeTruthy();
		}
		for (const name of WALLET_MCP_FREE_TOOLS) {
			expect(catalogByName[name], name).toBeTruthy();
			expect(PUBLIC_FREE_TOOLS.has(name), name).toBe(true);
		}
	});

	it('names no tool, argument or field the listed tools do not have', () => {
		const argNames = new Set(
			WALLET_MCP_TOOLS.flatMap((n) => Object.keys(catalogByName[n].inputSchema?.properties || {})),
		);
		const tokens = new Set([...body.matchAll(/`([a-z][a-zA-Z0-9]*_[a-zA-Z0-9_]+|[a-z]+[A-Z][a-zA-Z]+)`/g)].map((m) => m[1]));
		const unknown = [...tokens].filter(
			(t) =>
				!WALLET_MCP_TOOLS.includes(t) &&
				!WALLET_MCP_OWN_TOOLS.has(t) &&
				!RESULT_FIELDS.has(t) &&
				!argNames.has(t) &&
				t !== 'structuredContent' &&
				t !== 'isError',
		);
		expect(unknown).toEqual([]);
		const unlisted = [...tokens].filter((t) => catalogByName[t] && !WALLET_MCP_TOOLS.includes(t));
		expect(unlisted).toEqual([]);
	});

	it('never calls Coinbase a partner', () => {
		expect(draft).not.toMatch(/partner/i);
		expect(listing).not.toMatch(/partner/i);
	});
});
