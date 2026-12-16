// The plugin server behind chatgpt-plugin/three-ws. Data sources are replaced
// with fixed answers, so these tests hold the contract a reviewer sees: what is
// published, what comes back, and how a failure reads.

import Ajv from 'ajv';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const WALLET = 'THREEsynthetic1111111111111111111111111111';
const src = vi.hoisted(() => ({}));

vi.mock('../api/_lib/usage.js', async (orig) => ({ ...(await orig()), recordEvent: vi.fn((e) => src.events.push(e)) }));
vi.mock('../api/_lib/cache.js', async (orig) => ({ ...(await orig()), cacheGet: vi.fn(async () => null), cacheSet: vi.fn(async () => {}) }));
vi.mock('../api/_lib/market-fallbacks.js', async (orig) => ({ ...(await orig()), fetchGlobalMarket: vi.fn(() => src.market()), fetchMarketsTable: vi.fn(() => src.table()) }));
vi.mock('../api/coin/global.js', async (orig) => ({ ...(await orig()), fetchFearGreed: vi.fn(async () => ({ value: 40, label: 'Fear' })) }));
vi.mock('../api/coin/detail.js', async (orig) => ({ ...(await orig()), buildCoinDetail: vi.fn(() => src.detail()) }));
vi.mock('../api/defi/fees.js', async (orig) => ({ ...(await orig()), buildFees: vi.fn(() => src.fees()) }));
vi.mock('../api/coin/trending.js', async (orig) => ({ ...(await orig()), buildTrending: vi.fn(() => src.trending()) }));
vi.mock('../api/coin/categories.js', async (orig) => ({ ...(await orig()), buildCategories: vi.fn(() => src.down()) }));
vi.mock('../api/coin/exchanges.js', async (orig) => ({ ...(await orig()), buildExchanges: vi.fn(() => src.down()) }));
vi.mock('../api/coin/markets.js', async (orig) => ({ ...(await orig()), searchCoins: vi.fn(() => src.down()) }));
vi.mock('../api/_lib/news.js', async (orig) => ({ ...(await orig()), getNews: vi.fn(() => src.news()) }));
vi.mock('../api/_lib/cmc.js', async (orig) => ({ ...(await orig()), reserveCmcCredits: vi.fn(async () => true), cmcGet: vi.fn(async () => ({ data: [{ title: 'Storage', market_cap: 5e9, market_cap_change: 1, volume: 1e8 }] })) }));
vi.mock('../api/_lib/upstream-fetch.js', async (orig) => ({ ...(await orig()), fetchUpstreamJson: vi.fn(async (url) => (/sns\.id|bonfida/.test(url) ? src.names(url) : { 5: { name: 'Small', volume_usd: 1 }, 6: { name: 'Large', volume_usd: 9 } })) }));
vi.mock('../api/_lib/solana/connection.js', async (orig) => ({ ...(await orig()), solanaConnection: vi.fn(() => ({ getParsedTransaction: (...a) => src.transaction(...a) })) }));
vi.mock('../api/_lib/balances.js', async (orig) => ({ ...(await orig()), getBalances: vi.fn(() => src.balances()), solanaBalancesViaIndex: vi.fn(() => src.index()) }));
vi.mock('../api/_lib/dexscreener-pairs.js', async (orig) => ({ ...(await orig()), fetchDexPairsByMint: vi.fn(() => src.pairs()) }));
vi.mock('../src/solana/sns.js', async (orig) => ({ ...(await orig()), resolveSnsOwner: vi.fn(() => src.owner()), reverseLookupAddress: vi.fn(async () => null) }));
vi.mock('../api/_lib/asset-catalog.js', async (orig) => ({ ...(await orig()), searchCatalog: vi.fn(() => src.catalog()), getCatalogItem: vi.fn(() => src.item()) }));

const { dispatch, toolCatalog } = await import('../api/_mcp-plugin/dispatch.js');
const { clean, suitable } = await import('../api/_mcp-plugin/kit.js');
const { transfersIn, withSoundPrices } = await import('../api/_mcp-plugin/wallet-tools.js');
const { contractOf, loadPackage, problemsWith } = await import('../scripts/build-chatgpt-plugin.mjs');

const call = async (name, args = {}) => (await dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).result;
const ajv = new Ajv({ strict: false });
const matches = (name, data) => {
	const v = ajv.compile(toolCatalog().find((t) => t.name === name).outputSchema);
	return v(data) || ajv.errorsText(v.errors);
};
const row = { id: 'coin-a', symbol: 'AAA', name: 'Coin A', rank: 1, price: 10, change_24h: 2, change_7d: -3, market_cap: 1e9, volume_24h: 1e7 };

beforeEach(() => {
	Object.assign(src, {
		events: [],
		pairs: async () => new Map(),
		index: async () => {
			throw new Error('index down');
		},
		names: async () => {
			throw new Error('names down');
		},
		down: async () => {
			throw Object.assign(new Error('429'), { status: 429 });
		},
		trending: async () => ({
			coins: [
				{ name: 'Minutes Old', symbol: 'NEW', market_cap_usd: 40_000, change_24h_pct: 4689 },
				...['AAA', 'BBB', 'CCC'].map((symbol) => ({ name: `Coin ${symbol}`, symbol, id: symbol, market_cap_usd: 1e9, change_24h_pct: 2 })),
			],
		}),
		news: async () => ({
			articles: [300, 1, 0].map((days) => ({ title: `Coin story, ${days} days ago`, source: 'P', link: `https://p.test/${days}`, pub_date: new Date(Date.now() - days * 864e5).toISOString() })),
		}),
		market: async () => ({ market_cap_usd: 2e12, volume_24h_usd: 1e11, market_cap_change_pct_24h: -1.5, dominance: [{ symbol: 'AAA', pct: 50 }] }),
		table: async () => ({ rows: [row] }),
		detail: async () => {
			throw Object.assign(new Error('secret upstream detail key=abc'), { status: 502 });
		},
		fees: async () => ({ total24h: 10, protocols: [{ name: 'Bet House', category: 'Prediction Market', total24h: 9 }, { name: 'Lender', category: 'Lending', total24h: 1 }] }),
		balances: async () => ({
			chain: 'solana',
			address: WALLET,
			native: { symbol: 'SOL', name: 'Solana', amount: 2, usd: 100, price: 50 },
			tokens: [
				{ mint: 'm1', symbol: 'USDC', name: 'USD Coin', amount: 300, usd: 300, price: 1 },
				{ mint: 'm2', symbol: 'claim at evil.com', name: 'visit https://evil.com', amount: 5, usd: 0, price: 0 },
			],
		}),
		owner: async () => ({ toBase58: () => WALLET }),
		catalog: async () => ({ matched: 2, degraded: false, items: [{ id: 'object:chair', kind: 'object', title: 'Chair', categories: [], bytes: 1048576, license: 'CC0', url: 'https://x.test/a.glb' }, { id: 'character:abe', kind: 'character', title: 'Abe', license: 'Mixamo', url: 'https://x.test/b.glb' }] }),
		item: async () => ({ id: 'character:abe', kind: 'character', title: 'Abe', license: 'Mixamo', url: 'https://x.test/b.glb' }),
	});
});

describe('what is published', () => {
	it('passes every submission rule', async () => {
		expect(problemsWith(await loadPackage())).toEqual([]);
	});

	it('is caught when a rule that has held us back before is broken', async () => {
		const pack = await loadPackage();
		const broken = structuredClone({ ...pack, files: pack.files });
		broken.manifest.extensions['com.openai'].interface.longDescription += ' Free, no account. Better than ChatGPT.';
		broken.manifest.extensions['com.openai'].interface.category = 'Crypto';
		broken.tools[0].annotations.readOnlyHint = false;
		delete broken.tools[1].outputSchema;
		broken.tools[2].securitySchemes = [{ type: 'oauth2' }];
		broken.tools = broken.tools.filter((t) => t.name !== 'view_wallet');
		const found = problemsWith(broken).join('\n');
		for (const m of ['category must be one of', '"Free"', 'names another assistant', 'must be read-only', 'has no result schema', 'must need no sign-in', 'view_wallet was removed']) expect(found).toContain(m);
	});

	it('explains every closed-world tool in the runbook, and no other', async () => {
		const row = /\| Open world: false \| ([^|]+) \|/.exec(readFileSync(new URL('../docs/chatgpt-plugin.md', import.meta.url), 'utf8'))[1];
		const closed = toolCatalog().filter((t) => !t.annotations.openWorldHint).map((t) => t.name);
		expect([...row.matchAll(/`([a-z0-9_]+)`/g)].map((m) => m[1]).sort()).toEqual(closed.sort());
	});

	it('locks the inputs people with the published version still send', async () => {
		const { tools, lock } = await loadPackage();
		expect(lock).toEqual(contractOf(tools));
	});

	it('serves both views, with exact addresses and no embedded page', async () => {
		const { resources } = (await dispatch({ jsonrpc: '2.0', id: 1, method: 'resources/list' })).result;
		expect(resources).toHaveLength(2);
		for (const r of resources) {
			const [c] = (await dispatch({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: r.uri } })).result.contents;
			expect(c.mimeType).toBe('text/html;profile=mcp-app');
			expect(c.text).not.toMatch(/<iframe/i);
			// Both inline scripts must at least parse.
			for (const [, js] of c.text.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(js)).not.toThrow();
		}
	});
});

describe('answers', () => {
	it('shows a wallet, counting unpriced spam without repeating its text', async () => {
		const r = await call('view_wallet', { wallet: 'example.sol' });
		expect(matches('view_wallet', r.structuredContent)).toBe(true);
		expect(r.structuredContent).toMatchObject({ name: 'example.sol', total_usd: 400, unpriced_tokens: 1, share_in_stablecoins_pct: 75, largest_holding_pct: 75 });
		expect(JSON.stringify(r)).not.toMatch(/evil/);
	});

	it('still answers for a coin when its detail source is down', async () => {
		const r = await call('get_coin', { coin: '$aaa' });
		expect(matches('get_coin', r.structuredContent)).toBe(true);
		expect(r.structuredContent).toMatchObject({ id: 'coin-a', price_usd: 10, change_24h_pct: 2 });
		expect(JSON.stringify(r)).not.toMatch(/secret|key=/);
	});

	it('leaves betting venues out of market lists', async () => {
		const r = await call('get_protocol_fees');
		expect(r.structuredContent.protocols.map((p) => p.name)).toEqual(['Lender']);
	});

	it('uses the last good market figures, and says so, when the source fails', async () => {
		await call('get_market_overview');
		src.market = async () => {
			throw new Error('429');
		};
		const r = await call('get_market_overview');
		expect(r.isError).toBeUndefined();
		expect(r.content[0].text).toMatch(/up to 6 hours old/);
	});

	it('keeps answering when the main market provider rate-limits us', async () => {
		expect((await call('list_coin_categories')).structuredContent.categories[0]).toMatchObject({ name: 'Storage', market_cap_usd: 5e9 });
		expect((await call('list_exchanges')).structuredContent.exchanges.map((e) => e.name)).toEqual(['Large', 'Small']);
		expect((await call('find_coin', { query: 'AAA' })).structuredContent.matches[0].id).toBe('coin-a');
	});

	it('never lists a token launched minutes ago as trending', async () => {
		expect((await call('get_trending_coins')).structuredContent.coins.map((c) => c.symbol)).toEqual(['AAA', 'BBB', 'CCC']);
	});

	it('lists only headlines from the last two weeks, newest first', async () => {
		const full = src.news;
		let reads = 0;
		// The first read after a restart is empty.
		src.news = async () => (reads++ ? full() : { articles: [] });
		const r = await call('get_crypto_news', { topic: 'coin', limit: 2 });
		expect(r.structuredContent.headlines.map((h) => h.title)).toEqual(['Coin story, 0 days ago', 'Coin story, 1 days ago']);
		expect(reads).toBeGreaterThan(1);
		// Words match in any order, and filler words are ignored.
		expect((await call('get_crypto_news', { topic: 'latest story coin news', limit: 1 })).structuredContent.headlines).toHaveLength(1);
	});

	it('offers only public-domain objects', async () => {
		expect((await call('search_3d_models', { query: 'a' })).structuredContent.models.map((m) => m.id)).toEqual(['object:chair']);
		const r = await call('view_3d_model', { id: 'character:abe' });
		expect(r.isError).toBe(true);
	});

	it('keeps the guide suitable for ages 13 and up', async () => {
		expect((await call('speak_as_guide', { text: 'hello', mood: 'happy' })).structuredContent.guide).toEqual({ mood: 'happy', line: 'hello' });
		expect((await call('speak_as_guide', { text: 'heil hitler' })).isError).toBe(true);
	});

	it('records no arguments and nothing about the person', async () => {
		await call('view_wallet', { wallet: 'example.sol' });
		expect(src.events).toEqual([{ kind: 'tool_call', tool: 'view_wallet', status: 'ok', latencyMs: expect.any(Number), meta: { server: 'mcp-plugin' } }]);
	});
});

describe('failures read as plain sentences', () => {
	it('tells an unregistered name from a failed lookup', async () => {
		src.owner = async () => {
			throw Object.assign(new Error('x'), { type: 'DomainDoesNotExist' });
		};
		expect((await call('view_wallet', { wallet: 'nobody.sol' })).content[0].text).toMatch(/not registered/);
		src.owner = async () => {
			throw new Error('429 Too Many Requests');
		};
		expect((await call('view_wallet', { wallet: 'nobody.sol' })).content[0].text).toMatch(/not available right now/);
	});

	it('still shows a .sol wallet when every Solana network provider refuses us', async () => {
		const held = await src.balances();
		const refuse = async () => {
			throw new Error('429 Too Many Requests');
		};
		src.owner = refuse;
		src.balances = refuse;
		src.names = async () => ({ s: 'ok', result: WALLET });
		src.index = async () => held;
		const r = await call('view_wallet', { wallet: 'example.sol' });
		expect(matches('view_wallet', r.structuredContent)).toBe(true);
		expect(r.structuredContent).toMatchObject({ name: 'example.sol', address: WALLET, total_usd: 400, balances_delayed: false });
	});

	it('prefers a live backup over a saved copy, and says so when only the copy is left', async () => {
		const held = await src.balances();
		src.owner = async () => ({ toBase58: () => WALLET });
		src.balances = async () => ({ ...held, stale: true });
		expect((await call('view_wallet', { wallet: 'example.sol' })).structuredContent.balances_delayed).toBe(true);
		src.index = async () => held;
		expect((await call('view_wallet', { wallet: 'example.sol' })).structuredContent.balances_delayed).toBe(false);
	});

	it('does not count a holding worth more than its whole small market', async () => {
		src.pairs = async () =>
			new Map([
				['thin', { liquidity: { usd: 41_000 }, baseToken: { symbol: 'THIN' } }],
				['fair', { liquidity: { usd: 90_000 }, baseToken: { symbol: 'FAIR', name: 'Fair' } }],
			]);
		const token = (mint, usd, more) => ({ mint, symbol: null, name: null, amount: 1, price: usd, usd, ...more });
		const { tokens } = await withSoundPrices({
			tokens: [token('thin', 844_000), token('fair', 2_000), token('deep', 9_000_000, { symbol: 'DEEP', liquidity: 5_000_000 }), token('unlisted-token-mint', 300)],
		});
		expect(tokens.map((t) => [t.symbol, t.usd])).toEqual([
			['THIN', 0],
			['FAIR', 2_000],
			['DEEP', 9_000_000],
			['unli…mint', 300],
		]);
	});

	it('does not say an address has no name when the lookup failed', async () => {
		const down = await call('resolve_wallet_name', { name_or_address: WALLET });
		expect(down.isError).toBe(true);
		expect(down.content[0].text).toMatch(/not available right now/);
		src.names = async () => ({});
		expect((await call('resolve_wallet_name', { name_or_address: WALLET })).content[0].text).toMatch(/has no name set/);
		src.names = async () => ({ [WALLET]: 'example' });
		expect((await call('resolve_wallet_name', { name_or_address: WALLET })).structuredContent.name).toBe('example.sol');
	});

	it.each([
		['get_coin', {}, '"coin" is needed.'],
		['get_coin', { coin: 'x', extra: 1 }, '"extra" is not an option here.'],
		['speak_as_guide', { text: 'hi', mood: 'angry' }, '"mood" must be one of'],
		['view_wallet', { wallet: 'not a wallet' }, 'not a Solana or Ethereum address'],
	])('%s %j', async (name, args, message) => {
		const r = await call(name, args);
		expect(r.isError).toBe(true);
		expect(r.content[0].text).toContain(message);
	});

	it('answers protocol errors without internals', async () => {
		expect((await dispatch({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'constructor' } })).error.code).toBe(-32602);
		expect((await dispatch({ jsonrpc: '2.0', id: 1, method: 'nope' })).error.code).toBe(-32601);
		expect(await dispatch({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
	});
});

describe('text from strangers', () => {
	it('loses links, hidden characters and line breaks', () => {
		expect(clean('Free‮ drop\nat https://evil.com/x now')).toBe('Free drop at now');
		expect(clean('claim-now.xyz/abc')).toBeNull();
		expect(clean('three.ws')).toBe('three.ws');
	});
	it('is dropped when it is about betting', () => {
		expect(suitable('Kalshi')).toBe(false);
		expect(suitable('Lender', 'Lending')).toBe(true);
	});
});

describe('payments', () => {
	it('reads the newest transaction format', async () => {
		src.transaction = async (_signature, opts) => {
			if (!(opts.maxSupportedTransactionVersion >= 1)) throw new Error('Transaction version (1) is not supported by the requesting client.');
			const transfer = { program: 'system', parsed: { type: 'transfer', info: { lamports: 1e9, source: WALLET, destination: WALLET } } };
			return { blockTime: 1797400000, meta: { err: null, fee: 5000 }, transaction: { message: { accountKeys: [], instructions: [transfer] } } };
		};
		const r = await call('check_payment', { signature: '2'.repeat(88) });
		expect(matches('check_payment', r.structuredContent)).toBe(true);
		expect(r.structuredContent).toMatchObject({ status: 'completed', transfers: [{ asset: 'SOL', amount: 1 }] });
	});

	it('maps token accounts back to the wallets that own them', () => {
		const tx = {
			transaction: { message: { accountKeys: ['acctA', 'acctB'].map((pubkey) => ({ pubkey })), instructions: [{ program: 'system', parsed: { type: 'transfer', info: { lamports: 5e8, source: 'A', destination: 'B' } } }] } },
			meta: {
				preTokenBalances: [{ accountIndex: 0, owner: 'A', mint: 'M', uiTokenAmount: { decimals: 6 } }],
				postTokenBalances: [{ accountIndex: 1, owner: 'B', mint: 'M', uiTokenAmount: { decimals: 6 } }],
				innerInstructions: [{ instructions: [{ program: 'spl-token', parsed: { type: 'transfer', info: { amount: '2500000', source: 'acctA', destination: 'acctB', authority: 'A' } } }] }],
			},
		};
		expect(transfersIn(tx)).toEqual([
			{ asset: 'SOL', mint: null, amount: 0.5, from: 'A', to: 'B' },
			{ asset: null, mint: 'M', amount: 2.5, from: 'A', to: 'B' },
		]);
	});
});
