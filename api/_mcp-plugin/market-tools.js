// Market, DeFi and news reads. Every number comes from the same builders the
// three.ws /markets and /coins pages run on, with their caches and fallbacks.

import { fetchGlobalMarket, fetchMarketsTable } from '../_lib/market-fallbacks.js';
import { fetchFearGreed } from '../coin/global.js';
import { searchCoins } from '../coin/markets.js';
import { buildCoinDetail } from '../coin/detail.js';
import { buildPriceChart } from '../coin/ohlc.js';
import { buildTrending } from '../coin/trending.js';
import { buildCategories } from '../coin/categories.js';
import { buildExchanges } from '../coin/exchanges.js';
import { buildDerivativeTickers } from '../coin/derivatives.js';
import { buildGasReport } from '../coin/gas.js';
import { queryYieldPools } from '../defi/yields.js';
import { buildProtocols } from '../defi/protocols.js';
import { buildChains } from '../defi/chains.js';
import { buildStablecoins } from '../defi/stablecoins.js';
import { buildDexVolumes } from '../defi/dex-volumes.js';
import { buildFees } from '../defi/fees.js';
import { getNews } from '../_lib/news.js';
import { cmcGet, reserveCmcCredits } from '../_lib/cmc.js';
import { fetchUpstreamJson } from '../_lib/upstream-fetch.js';
import { B, N, PluginToolError, T, clean, httpsUrl, input, int, list, num, obj, pct, source, steady, str, suitable, usd } from './kit.js';

const COIN = str('Coin name, ticker or id, for example "Solana", "SOL" or "solana".', { minLength: 1, maxLength: 64 });
const LIMIT = (max = 25, fallback = 10) => int(`How many rows to return, 1 to ${max}.`, 1, max, fallback);

const COIN_ROW = {
	rank: N,
	name: T,
	symbol: T,
	id: T,
	price_usd: N,
	change_24h_pct: N,
	change_7d_pct: N,
	market_cap_usd: N,
	volume_24h_usd: N,
};

const coinRow = (c) => ({
	rank: num(c.rank, 0),
	name: clean(c.name, 60),
	symbol: clean(c.symbol, 16),
	id: c.id || null,
	price_usd: num(c.price, 4),
	change_24h_pct: num(c.change_24h),
	change_7d_pct: num(c.change_7d),
	market_cap_usd: num(c.market_cap, 0),
	volume_24h_usd: num(c.volume_24h, 0),
});

const topCoins = () => steady('top-coins', 'Market data', () => fetchMarketsTable({ page: 1, perPage: 100, sparkline: false }));

/**
 * Turn what a person types into a coin id. The ranked table is tried first, so
 * "SOL" is the large coin with that ticker and never an unrelated small one.
 * @returns {Promise<{ id: string, row: object|null }>}
 */
export async function resolveCoin(query) {
	const q = String(query).trim().toLowerCase().replace(/^\$/, '');
	const table = await topCoins().catch(() => null);
	const rows = table?.value.rows || [];
	const row =
		rows.find((c) => c.id === q) ||
		rows.find((c) => c.symbol?.toLowerCase() === q) ||
		rows.find((c) => c.name?.toLowerCase() === q);
	if (row) return { id: row.id, row };
	const found = await source('Coin search', () => findCoins(q));
	const hit = found.find((c) => c.id === q || c.symbol?.toLowerCase() === q || c.name?.toLowerCase() === q) || found[0];
	if (!hit) throw new PluginToolError(`No coin matches "${clean(query, 40)}". Try the full name or the ticker.`);
	return { id: hit.id, row: null };
}

// Second sources for the two lists that only CoinGecko fed. It rate-limits a
// busy server, and an empty answer would look like a broken tool.
async function loadCategories() {
	try {
		return await buildCategories();
	} catch (err) {
		if (!(await reserveCmcCredits(1))) throw err;
		const { data } = await cmcGet('/v1/cryptocurrency/categories?limit=200', { name: 'cmc-categories' });
		if (!Array.isArray(data) || !data.length) throw err;
		return { categories: data.map((c) => ({ name: c.title || c.name, market_cap: c.market_cap, market_cap_change_24h: c.market_cap_change, volume_24h: c.volume })) };
	}
}

async function loadExchanges() {
	try {
		return await buildExchanges();
	} catch (err) {
		const raw = await fetchUpstreamJson('https://api.coinlore.com/api/exchanges/', { headers: { accept: 'application/json' } }, { name: 'coinlore-exchanges', timeoutMs: 8_000, attempts: 2 });
		const rows = Object.values(raw || {}).filter((e) => e?.name && Number(e.volume_usd) > 0);
		if (!rows.length) throw err;
		return { exchanges: rows.sort((a, b) => b.volume_usd - a.volume_usd).map((e) => ({ name: e.name, volume_24h_usd: e.volume_usd })) };
	}
}

// The trending feed's own backup lists tokens launched minutes ago, which swing by
// thousands of percent. Only established coins are ever shown here.
const ESTABLISHED_USD = 50_000_000;
async function loadTrending() {
	const { coins } = await buildTrending();
	const established = (coins || []).filter((c) => Number(c.market_cap_usd) >= ESTABLISHED_USD && suitable(c.name, c.symbol));
	// One or two survivors means the feed is on that backup, so the last good list
	// is the better answer.
	if (established.length < 3) throw new Error('the trending feed has no established coins');
	return { coins: established };
}

const NEWS_DAYS = 14;
const NEWS_WAITS_MS = [0, 1_500, 2_500, 3_500, 4_500];
const readFeed = () => getNews({ limit: 600, curated: true });

/**
 * Start loading the publishers' feeds without waiting for them. They take up to
 * a minute after a restart, so the server does this on the first connection,
 * before anyone asks for news. Later calls find them loaded.
 */
let warmed = false;
export function warmNews() {
	if (warmed) return;
	warmed = true;
	readFeed().catch(() => {
		warmed = false;
	});
}

// Words that describe the request rather than the topic.
const NEWS_FILLER = new Set(['news', 'latest', 'recent', 'crypto', 'cryptocurrency', 'headlines', 'about', 'the', 'and', 'on', 'for', 'of', 'in']);

/**
 * Headlines from the last two weeks, newest first. A headline matches when its
 * title, summary or tickers hold every word of the topic. A short answer is
 * asked for again while the feeds are still loading.
 */
async function recentNews(topic, limit) {
	const words = topic.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !NEWS_FILLER.has(w));
	let rows = [];
	for (const wait of NEWS_WAITS_MS) {
		if (wait) await new Promise((done) => setTimeout(done, wait));
		const { articles } = await readFeed();
		const oldest = Date.now() - NEWS_DAYS * 86_400_000;
		rows = (articles || [])
			.filter((a) => Date.parse(a.pub_date) >= oldest)
			.filter((a) => {
				const text = `${a.title} ${a.description || ''} ${(a.tickers || []).join(' ')}`.toLowerCase();
				return words.every((w) => text.includes(w));
			})
			.sort((a, b) => Date.parse(b.pub_date) - Date.parse(a.pub_date))
			.map((a) => ({ title: clean(a.title, 200), publisher: clean(a.source, 60), published: String(a.pub_date).slice(0, 10), link: httpsUrl(a.link) }))
			.filter((a) => a.title && a.link && suitable(a.title));
		if (rows.length >= Math.min(limit, 3)) break;
	}
	return rows.slice(0, limit);
}

/** Coins matching a name or ticker, from the ranked table when search is down. */
async function findCoins(query) {
	const q = query.trim().toLowerCase().replace(/^\$/, '');
	try {
		return (await searchCoins(q)).coins;
	} catch (err) {
		const { value } = await topCoins();
		const rows = value.rows.filter((c) => c.symbol?.toLowerCase() === q || c.name?.toLowerCase().includes(q));
		if (!rows.length) throw err;
		return rows.slice(0, 10);
	}
}

const moodFor = (change) => (change === null ? 'neutral' : change >= 1 ? 'happy' : change <= -1 ? 'concerned' : 'neutral');

export const MARKET_TOOLS = [
	{
		name: 'get_market_overview',
		title: 'Get market overview',
		widget: 'guide',
		status: ['Reading the market…', 'Market overview ready'],
		description:
			'Use this when the user asks how the crypto market is doing overall. Returns total market value, 24-hour change and volume, the share held by the largest coins, and the fear and greed index, shown by the 3D guide.',
		inputSchema: input(),
		outputSchema: obj({
			view: { type: 'string' },
			market_cap_usd: N,
			market_cap_change_24h_pct: N,
			volume_24h_usd: N,
			dominance: list(obj({ symbol: T, share_pct: N })),
			fear_greed: obj({ value: N, label: T }),
			guide: obj({ mood: T, line: T }),
		}),
		async run() {
			const [{ value: market, note }, fng] = await Promise.all([
				steady('market', 'Market data', () => fetchGlobalMarket()),
				fetchFearGreed().catch(() => null),
			]);
			const change = num(market.market_cap_change_pct_24h);
			const index = { value: num(fng?.value, 0), label: clean(fng?.label, 30) };
			const line =
				`The whole crypto market is worth ${usd(market.market_cap_usd)}, ${pct(change)} over 24 hours.` +
				(index.value === null ? '' : ` The fear and greed index reads ${index.value} out of 100, ${index.label?.toLowerCase()}.`);
			return {
				data: {
					view: 'market',
					market_cap_usd: num(market.market_cap_usd, 0),
					market_cap_change_24h_pct: change,
					volume_24h_usd: num(market.volume_24h_usd, 0),
					dominance: (market.dominance || []).slice(0, 5).map((d) => ({ symbol: clean(d.symbol, 16), share_pct: num(d.pct) })),
					fear_greed: index,
					guide: { mood: moodFor(change), line },
				},
				text: line + note,
			};
		},
	},
	{
		name: 'list_top_coins',
		title: 'List top coins',
		status: ['Loading top coins…', 'Top coins loaded'],
		description:
			'Use this when the user wants the largest cryptocurrencies by market value, with price, 24-hour and 7-day change, market value and volume.',
		inputSchema: input({ limit: LIMIT(50) }),
		outputSchema: obj({ coins: list(obj(COIN_ROW)) }),
		async run({ limit }) {
			const { value, note } = await topCoins();
			const coins = value.rows.slice(0, limit).map(coinRow);
			return { data: { coins }, text: coins.map((c) => `${c.rank}. ${c.name} (${c.symbol}): ${usd(c.price_usd)}, ${pct(c.change_24h_pct)} in 24h`).join('\n') + note };
		},
	},
	{
		name: 'find_coin',
		title: 'Find a coin',
		status: ['Searching coins…', 'Search finished'],
		description:
			'Use this when the user names a coin that could match several projects and you need to see the matches with their market rank. For prices, use get_coin.',
		inputSchema: input({ query: str('Coin name or ticker to search for.', { minLength: 1, maxLength: 64 }) }, ['query']),
		outputSchema: obj({ matches: list(obj({ id: T, name: T, symbol: T, rank: N })) }),
		async run({ query }) {
			const coins = await source('Coin search', () => findCoins(query));
			const matches = coins.filter((c) => suitable(c.name, c.symbol)).map((c) => ({ id: c.id, name: clean(c.name, 60), symbol: clean(c.symbol, 16), rank: num(c.rank, 0) }));
			return {
				data: { matches },
				text: matches.length ? matches.map((m) => `${m.name} (${m.symbol}), rank ${m.rank ?? 'unranked'}`).join('\n') : 'No coins match that search.',
			};
		},
	},
	{
		name: 'get_coin',
		title: 'Get coin details',
		widget: 'guide',
		status: ['Looking up the coin…', 'Coin details ready'],
		description:
			'Use this when the user asks about one coin: its price, recent changes, market value, volume, supply or all-time high. Accepts a name, ticker or id. For a token known only by its contract address, use get_token.',
		inputSchema: input({ coin: COIN }, ['coin']),
		outputSchema: obj({
			view: { type: 'string' },
			id: T,
			name: T,
			symbol: T,
			rank: N,
			price_usd: N,
			change_24h_pct: N,
			change_7d_pct: N,
			change_30d_pct: N,
			market_cap_usd: N,
			volume_24h_usd: N,
			circulating_supply: N,
			max_supply: N,
			all_time_high_usd: N,
			below_all_time_high_pct: N,
			website: T,
			guide: obj({ mood: T, line: T }),
		}),
		async run({ coin }) {
			const { id, row } = await resolveCoin(coin);
			const detail = await source('Coin data', () => buildCoinDetail({ id })).catch((err) => {
				if (row) return null;
				throw err;
			});
			const c = detail?.coin || {};
			const m = c.market || {};
			const first = (...values) => values.map((v) => num(v, 4)).find((v) => v !== null) ?? null;
			const data = {
				view: 'coin',
				id,
				name: clean(c.name || row?.name, 60),
				symbol: clean(c.symbol || row?.symbol, 16),
				rank: num(c.rank ?? row?.rank, 0),
				price_usd: first(m.price, row?.price),
				change_24h_pct: num(m.change_pct?.h24 ?? row?.change_24h),
				change_7d_pct: num(m.change_pct?.d7 ?? row?.change_7d),
				change_30d_pct: num(m.change_pct?.d30),
				market_cap_usd: num(m.market_cap ?? row?.market_cap, 0),
				volume_24h_usd: num(m.volume_24h ?? row?.volume_24h, 0),
				circulating_supply: num(m.circulating, 0),
				max_supply: num(m.max, 0),
				all_time_high_usd: first(m.ath),
				below_all_time_high_pct: num(m.ath_change_pct === null || m.ath_change_pct === undefined ? null : Math.abs(m.ath_change_pct)),
				website: httpsUrl(c.links?.homepage),
			};
			const line = `${data.name} is at ${usd(data.price_usd)}, ${pct(data.change_24h_pct)} over 24 hours${data.change_7d_pct === null ? '' : ` and ${pct(data.change_7d_pct)} over 7 days`}.`;
			return { data: { ...data, guide: { mood: moodFor(data.change_24h_pct), line } }, text: line };
		},
	},
	{
		name: 'get_price_history',
		title: 'Get price history',
		widget: 'guide',
		status: ['Drawing the chart…', 'Chart ready'],
		description:
			'Use this when the user wants a price chart or wants to know how a coin moved over a period. Returns the start, end, high and low prices and a line chart for 1, 7, 30, 90 or 365 days.',
		inputSchema: input(
			{ coin: COIN, days: { type: 'integer', enum: [1, 7, 30, 90, 365], default: 30, description: 'Length of the period in days.' } },
			['coin'],
		),
		outputSchema: obj({
			view: { type: 'string' },
			id: T,
			name: T,
			days: N,
			start_price_usd: N,
			end_price_usd: N,
			high_usd: N,
			low_usd: N,
			change_pct: N,
			points: list(obj({ date: T, price_usd: N })),
			guide: obj({ mood: T, line: T }),
		}),
		async run({ coin, days }) {
			const { id, row } = await resolveCoin(coin);
			const { data: series } = await source('Price history', () => buildPriceChart(id, days));
			if (!series?.length) throw new PluginToolError('No price history is available for that coin and period.');
			const prices = series.map((p) => p[1]);
			const step = Math.max(1, Math.ceil(series.length / 60));
			const kept = series.filter((_, i) => i % step === 0 || i === series.length - 1);
			const start = prices[0];
			const end = prices.at(-1);
			const change = start ? ((end - start) / start) * 100 : null;
			const name = clean(row?.name, 60) || id;
			const line = `${name} went from ${usd(start)} to ${usd(end)} over ${days === 1 ? 'the last day' : `${days} days`}, ${pct(change)}.`;
			return {
				data: {
					view: 'chart',
					id,
					name,
					days,
					start_price_usd: num(start, 4),
					end_price_usd: num(end, 4),
					high_usd: num(Math.max(...prices), 4),
					low_usd: num(Math.min(...prices), 4),
					change_pct: num(change),
					points: kept.map(([t, p]) => ({ date: new Date(t).toISOString().slice(0, days <= 7 ? 16 : 10), price_usd: num(p, 4) })),
					guide: { mood: moodFor(num(change)), line },
				},
				text: `${line} High ${usd(Math.max(...prices))}, low ${usd(Math.min(...prices))}.`,
			};
		},
	},
	{
		name: 'get_trending_coins',
		title: 'Get trending coins',
		status: ['Checking what is trending…', 'Trending coins loaded'],
		description: 'Use this when the user asks which coins people are searching for most right now. Only coins worth at least $50 million are listed. Popularity in searches is not a sign of quality.',
		inputSchema: input({ limit: LIMIT(15) }),
		outputSchema: obj({ coins: list(obj({ name: T, symbol: T, id: T, rank: N, price_usd: N, change_24h_pct: N, market_cap_usd: N })) }),
		async run({ limit }) {
			const { value, note } = await steady('trending', 'Trending data', loadTrending);
			const coins = value.coins.slice(0, limit).map((c) => ({
				name: clean(c.name, 60),
				symbol: clean(c.symbol, 16),
				id: c.id || null,
				rank: num(c.rank, 0),
				price_usd: num(c.price_usd, 4),
				change_24h_pct: num(c.change_24h_pct),
				market_cap_usd: num(c.market_cap_usd, 0),
			}));
			return { data: { coins }, text: coins.map((c) => `${c.name} (${c.symbol}): ${usd(c.price_usd)}, ${pct(c.change_24h_pct)} in 24h`).join('\n') + note };
		},
	},
	{
		name: 'list_coin_categories',
		title: 'List coin categories',
		status: ['Loading categories…', 'Categories loaded'],
		description: 'Use this when the user asks which parts of the crypto market, such as smart contract platforms or stablecoins, are largest or moving most.',
		inputSchema: input({ limit: LIMIT(), sort: { type: 'string', enum: ['size', 'gainers', 'decliners'], default: 'size', description: 'Order by market value, by largest 24-hour rise, or by largest 24-hour fall.' } }),
		outputSchema: obj({ categories: list(obj({ name: T, market_cap_usd: N, change_24h_pct: N, volume_24h_usd: N })) }),
		async run({ limit, sort }) {
			const { value: built, note } = await steady('categories', 'Category data', loadCategories);
			const rows = (built.categories || []).filter((c) => suitable(c.name) && Number(c.market_cap) > (sort === 'size' ? 0 : 100_000_000));
			const key = { size: (a, b) => b.market_cap - a.market_cap, gainers: (a, b) => b.market_cap_change_24h - a.market_cap_change_24h, decliners: (a, b) => a.market_cap_change_24h - b.market_cap_change_24h }[sort];
			const categories = [...rows].sort(key).slice(0, limit).map((c) => ({
				name: clean(c.name, 60),
				market_cap_usd: num(c.market_cap, 0),
				change_24h_pct: num(c.market_cap_change_24h),
				volume_24h_usd: num(c.volume_24h, 0),
			}));
			return { data: { categories }, text: categories.map((c) => `${c.name}: ${usd(c.market_cap_usd)}, ${pct(c.change_24h_pct)} in 24h`).join('\n') + note };
		},
	},
	{
		name: 'list_exchanges',
		title: 'List exchanges',
		status: ['Loading exchanges…', 'Exchanges loaded'],
		description: 'Use this when the user asks which crypto exchanges trade the most or how long an exchange has operated. Figures describe activity and are not an endorsement.',
		inputSchema: input({ limit: LIMIT() }),
		outputSchema: obj({ exchanges: list(obj({ name: T, volume_24h_usd: N, trust_score: N, year_established: N, country: T })) }),
		async run({ limit }) {
			const { value: built, note } = await steady('exchanges', 'Exchange data', loadExchanges);
			const exchanges = (built.exchanges || []).slice(0, limit).map((e) => ({
				name: clean(e.name, 60),
				volume_24h_usd: num(e.volume_24h_usd, 0),
				trust_score: num(e.trust_score, 0),
				year_established: num(e.year_established, 0),
				country: clean(e.country, 60),
			}));
			return { data: { exchanges }, text: exchanges.map((e) => `${e.name}: ${usd(e.volume_24h_usd)} in 24h`).join('\n') + note };
		},
	},
	{
		name: 'list_futures_markets',
		title: 'List futures markets',
		status: ['Loading futures data…', 'Futures data loaded'],
		description:
			'Use this when the user asks about crypto futures activity: funding rates, open interest or volume by exchange, for one asset or across the largest contracts. It only reads market data.',
		inputSchema: input({ asset: str('Optional ticker such as "SOL" to show only that asset.', { maxLength: 16 }), limit: LIMIT() }),
		outputSchema: obj({ contracts: list(obj({ exchange: T, contract: T, asset: T, price_usd: N, change_24h_pct: N, funding_rate_pct: N, open_interest_usd: N, volume_24h_usd: N })) }),
		async run({ asset, limit }) {
			const { value: built, note } = await steady('futures', 'Futures data', () => buildDerivativeTickers());
			const want = asset?.trim().toUpperCase().replace(/^\$/, '');
			const contracts = (built.tickers || [])
				.filter((t) => !want || t.index_id?.toUpperCase() === want)
				.slice(0, limit)
				.map((t) => ({
					exchange: clean(t.market, 60),
					contract: clean(t.symbol, 40),
					asset: clean(t.index_id, 16),
					price_usd: num(t.price, 4),
					change_24h_pct: num(t.change_24h),
					funding_rate_pct: num(t.funding_rate, 6),
					open_interest_usd: num(t.open_interest, 0),
					volume_24h_usd: num(t.volume_24h, 0),
				}));
			return {
				data: { contracts },
				text: contracts.length
					? contracts.map((c) => `${c.exchange} ${c.contract}: open interest ${usd(c.open_interest_usd)}, funding ${c.funding_rate_pct ?? 'unknown'}%`).join('\n') + note
					: `No large futures contract is listed for ${clean(asset, 16)}.`,
			};
		},
	},
	{
		name: 'get_ethereum_gas',
		title: 'Get Ethereum gas',
		status: ['Checking gas…', 'Gas prices ready'],
		description: 'Use this when the user asks what an Ethereum transaction costs right now. Returns slow, standard and fast gas prices with the dollar cost of common actions.',
		inputSchema: input(),
		outputSchema: obj({ eth_price_usd: N, speeds: list(obj({ speed: T, gas_price_gwei: N, costs: list(obj({ action: T, usd: N })) })) }),
		async run() {
			const { value: g, note } = await steady('gas', 'Gas data', () => buildGasReport());
			const speeds = (g.tiers || []).map((t) => ({
				speed: clean(t.key, 20),
				gas_price_gwei: num(t.gas_price_gwei, 4),
				costs: (t.actions || []).map((a) => ({ action: clean(a.label, 40), usd: num(a.usd, 4) })),
			}));
			return { data: { eth_price_usd: num(g.eth_price_usd), speeds }, text: speeds.map((s) => `${s.speed}: ${s.gas_price_gwei} gwei, ${s.costs.map((c) => `${c.action} ${usd(c.usd)}`).join(', ')}`).join('\n') + note };
		},
	},
	{
		name: 'get_crypto_news',
		title: 'Get crypto news',
		status: ['Finding headlines…', 'Headlines loaded'],
		description: 'Use this when the user asks for recent crypto headlines about a coin or topic. Returns headlines from the last two weeks with the publisher, date and a link to the original article, not the article text.',
		inputSchema: input({ topic: str('Coin, project or topic, for example "Solana".', { minLength: 2, maxLength: 64 }), limit: LIMIT(10, 6) }, ['topic']),
		outputSchema: obj({ headlines: list(obj({ title: T, publisher: T, published: T, link: T })) }),
		async run({ topic, limit }) {
			const headlines = await source('News', () => recentNews(topic.trim(), limit), 25_000);
			return { data: { headlines }, text: headlines.length ? headlines.map((h) => `${h.title} (${h.publisher}, ${h.published}) ${h.link}`).join('\n') : 'No recent headlines match that topic.' };
		},
	},
	{
		name: 'list_defi_protocols',
		title: 'List DeFi protocols',
		status: ['Loading protocols…', 'Protocols loaded'],
		description: 'Use this when the user asks which decentralized finance protocols hold the most value, optionally on one blockchain.',
		inputSchema: input({ chain: str('Optional blockchain name, for example "Solana".', { maxLength: 40 }), limit: LIMIT() }),
		outputSchema: obj({ protocols: list(obj({ name: T, category: T, chains: N, value_locked_usd: N, change_24h_pct: N, change_7d_pct: N })) }),
		async run({ chain, limit }) {
			const { value: built, note } = await steady('protocols', 'Protocol data', () => buildProtocols());
			const want = chain?.trim().toLowerCase();
			const protocols = (built.protocols || [])
				.filter((p) => suitable(p.name, p.category))
				.filter((p) => !want || (p.chains || []).some((c) => String(c).toLowerCase() === want))
				.slice(0, limit)
				.map((p) => ({ name: clean(p.name, 60), category: clean(p.category, 40), chains: num(p.chain_count, 0), value_locked_usd: num(p.tvl, 0), change_24h_pct: num(p.change_1d), change_7d_pct: num(p.change_7d) }));
			return { data: { protocols }, text: protocols.length ? protocols.map((p) => `${p.name} (${p.category}): ${usd(p.value_locked_usd)} locked across all its chains`).join('\n') + note : `None of the largest protocols run on ${clean(chain, 40)}.` };
		},
	},
	{
		name: 'list_defi_yields',
		title: 'List DeFi yields',
		status: ['Loading yield data…', 'Yield data loaded'],
		description:
			'Use this when the user asks what rates lending and liquidity pools currently pay. Returns the current annual rate, its 30-day average and the pool size. Rates change constantly and pools can lose money.',
		inputSchema: input({
			chain: str('Optional blockchain name, for example "Solana".', { maxLength: 40 }),
			search: str('Optional token or protocol to match.', { maxLength: 40 }),
			stablecoins_only: { type: 'boolean', default: false, description: 'Only pools made of stablecoins.' },
			limit: LIMIT(),
		}),
		outputSchema: obj({ pools: list(obj({ protocol: T, tokens: T, chain: T, annual_rate_pct: N, average_30d_pct: N, pool_size_usd: N, stablecoin: B })) }),
		async run({ chain, search, stablecoins_only, limit }) {
			const r = await source('Yield data', () =>
				queryYieldPools({ chain: chain?.trim().toLowerCase() || '', search: search?.trim().toLowerCase() || '', stablecoin: stablecoins_only ? true : undefined, minTvl: 1_000_000, limit }),
			);
			const pools = (r.pools || []).filter((p) => suitable(p.project, p.symbol)).map((p) => ({ protocol: clean(p.project, 60), tokens: clean(p.symbol, 60), chain: clean(p.chain, 40), annual_rate_pct: num(p.apy), average_30d_pct: num(p.apy_mean_30d), pool_size_usd: num(p.tvl_usd, 0), stablecoin: Boolean(p.stablecoin) }));
			return { data: { pools }, text: pools.length ? pools.map((p) => `${p.protocol} ${p.tokens} on ${p.chain}: ${p.annual_rate_pct ?? 'unknown'}% now, pool ${usd(p.pool_size_usd)}`).join('\n') : 'No pool above $1M matches that.' };
		},
	},
	{
		name: 'list_blockchains',
		title: 'List blockchains',
		status: ['Comparing blockchains…', 'Blockchains loaded'],
		description: 'Use this when the user wants to compare blockchains by the value held in their DeFi apps and their daily decentralized exchange volume.',
		inputSchema: input({ limit: LIMIT() }),
		outputSchema: obj({ blockchains: list(obj({ name: T, value_locked_usd: N, share_pct: N, exchange_volume_24h_usd: N })) }),
		async run({ limit }) {
			const { value: built, note } = await steady('chains', 'Blockchain data', () => buildChains());
			const blockchains = (built.chains || []).slice(0, limit).map((c) => ({ name: clean(c.name, 40), value_locked_usd: num(c.tvl, 0), share_pct: num(c.share_pct), exchange_volume_24h_usd: num(c.dex_volume_24h, 0) }));
			return { data: { blockchains }, text: blockchains.map((c) => `${c.name}: ${usd(c.value_locked_usd)} locked (${c.share_pct ?? 'unknown'}%)`).join('\n') + note };
		},
	},
	{
		name: 'list_stablecoins',
		title: 'List stablecoins',
		status: ['Loading stablecoins…', 'Stablecoins loaded'],
		description: 'Use this when the user asks about stablecoins: how large each one is, how it keeps its price, or whether it is trading away from its target.',
		inputSchema: input({ limit: LIMIT() }),
		outputSchema: obj({ total_usd: N, stablecoins: list(obj({ name: T, symbol: T, price_usd: N, backing: T, circulating_usd: N, chains: N })) }),
		async run({ limit }) {
			const { value: built, note } = await steady('stablecoins', 'Stablecoin data', () => buildStablecoins());
			const stablecoins = (built.stablecoins || []).slice(0, limit).map((s) => ({ name: clean(s.name, 60), symbol: clean(s.symbol, 16), price_usd: num(s.price, 5), backing: clean(s.peg_mechanism, 40), circulating_usd: num(s.circulating_usd, 0), chains: num(s.chain_count, 0) }));
			return { data: { total_usd: num(built.total_mcap, 0), stablecoins }, text: stablecoins.map((s) => `${s.name} (${s.symbol}): ${usd(s.circulating_usd)}, price ${s.price_usd ?? 'unknown'}, ${s.backing}`).join('\n') + note };
		},
	},
	{
		name: 'get_exchange_volume',
		title: 'Get DEX volume',
		status: ['Loading trading volume…', 'Trading volume ready'],
		description: 'Use this when the user asks how much is traded on decentralized exchanges and which ones lead.',
		inputSchema: input({ limit: LIMIT() }),
		outputSchema: obj({ total_24h_usd: N, total_7d_usd: N, change_week_pct: N, exchanges: list(obj({ name: T, volume_24h_usd: N, volume_7d_usd: N, share_pct: N })) }),
		async run({ limit }) {
			const { value: d, note } = await steady('dex-volume', 'Trading volume', () => buildDexVolumes());
			const exchanges = (d.protocols || []).filter((p) => suitable(p.name)).slice(0, limit).map((p) => ({ name: clean(p.name, 60), volume_24h_usd: num(p.total24h, 0), volume_7d_usd: num(p.total7d, 0), share_pct: num(p.share_pct) }));
			return {
				data: { total_24h_usd: num(d.total24h, 0), total_7d_usd: num(d.total7d, 0), change_week_pct: num(d.change_7dover7d), exchanges },
				text: `Decentralized exchanges traded ${usd(d.total24h)} in 24 hours.\n${exchanges.map((e) => `${e.name}: ${usd(e.volume_24h_usd)}`).join('\n')}${note}`,
			};
		},
	},
	{
		name: 'get_protocol_fees',
		title: 'Get protocol fees',
		status: ['Loading fee data…', 'Fee data ready'],
		description: 'Use this when the user asks which crypto protocols earn the most in fees from their users.',
		inputSchema: input({ limit: LIMIT() }),
		outputSchema: obj({ total_24h_usd: N, protocols: list(obj({ name: T, category: T, fees_24h_usd: N, fees_7d_usd: N, fees_30d_usd: N })) }),
		async run({ limit }) {
			const { value: d, note } = await steady('fees', 'Fee data', () => buildFees('fees'));
			const protocols = (d.protocols || []).filter((p) => suitable(p.name, p.category)).slice(0, limit).map((p) => ({ name: clean(p.name, 60), category: clean(p.category, 40), fees_24h_usd: num(p.total24h, 0), fees_7d_usd: num(p.total7d, 0), fees_30d_usd: num(p.total30d, 0) }));
			return { data: { total_24h_usd: num(d.total24h, 0), protocols }, text: protocols.map((p) => `${p.name}: ${usd(p.fees_24h_usd)} in 24h`).join('\n') + note };
		},
	},
];
