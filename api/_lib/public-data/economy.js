// Economy and market-context lookups: World Bank development indicators, the US
// Treasury's own debt and interest figures, European Central Bank reference
// exchange rates, and Apple's App Store and podcast directory. All keyless.

import { getJson, PublicDataInputError, text, int, clip } from './http.js';

// Friendly names for the indicators people actually ask about. Any other World
// Bank indicator code is passed through as given.
const INDICATORS = {
	gdp: { code: 'NY.GDP.MKTP.CD', label: 'GDP (current US$)' },
	gdp_per_capita: { code: 'NY.GDP.PCAP.CD', label: 'GDP per capita (current US$)' },
	gdp_growth: { code: 'NY.GDP.MKTP.KD.ZG', label: 'GDP growth (annual %)' },
	population: { code: 'SP.POP.TOTL', label: 'Population, total' },
	inflation: { code: 'FP.CPI.TOTL.ZG', label: 'Inflation, consumer prices (annual %)' },
	unemployment: { code: 'SL.UEM.TOTL.ZS', label: 'Unemployment, total (% of labor force)' },
	life_expectancy: { code: 'SP.DYN.LE00.IN', label: 'Life expectancy at birth (years)' },
};
const INDICATOR_CODE_RE = /^[A-Z0-9]{1,10}(?:\.[A-Z0-9]{1,10}){1,7}$/;
const COUNTRY_RE = /^[A-Za-z]{2,3}$/;

function parseCountries(value) {
	const list = (Array.isArray(value) ? value : String(value ?? '').split(/[,;\s]+/)).map((c) => text(c, 8)).filter(Boolean);
	if (!list.length) throw new PublicDataInputError('countries is required: ISO codes such as ["US", "JP"], or "WLD" for the world');
	if (list.length > 8) throw new PublicDataInputError('ask for at most 8 countries at a time');
	for (const code of list) {
		if (!COUNTRY_RE.test(code)) throw new PublicDataInputError(`"${clip(code, 20)}" is not an ISO country code. Use codes such as "US", "DEU" or "WLD"`);
	}
	return [...new Set(list.map((c) => c.toUpperCase()))];
}

export const worldBankIndicator = {
	name: 'world_bank_indicator',
	title: 'World Bank indicator lookup',
	vendor: 'World Bank',
	hosts: ['api.worldbank.org'],
	summary: 'Official country statistics (GDP, population, inflation, unemployment, life expectancy and 16,000 more) for up to 8 countries.',
	description:
		'Read an official World Bank development indicator for one or more countries, most recent years first. Named indicators: gdp, gdp_per_capita, gdp_growth, population, inflation, unemployment, life_expectancy. Any World Bank indicator code (for example "EN.ATM.CO2E.PC") also works. Use this when someone asks for a country statistic, or wants to compare countries on an economic or social measure.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['indicator', 'countries'],
		properties: {
			indicator: { type: 'string', description: `One of ${Object.keys(INDICATORS).join(', ')}, or a World Bank indicator code.` },
			countries: {
				type: 'array',
				items: { type: 'string' },
				description: 'ISO country codes (2 or 3 letters), up to 8, for example ["US", "CN", "IN"]. "WLD" is the world total.',
			},
			years: { type: 'integer', description: 'How many of the most recent yearly values to return per country, 1 to 10. Defaults to 1.' },
		},
	},
	async run(args) {
		const raw = text(args?.indicator, 80);
		const named = INDICATORS[raw.toLowerCase().replace(/[\s-]+/g, '_')];
		const code = named?.code || raw.toUpperCase();
		if (!INDICATOR_CODE_RE.test(code)) {
			throw new PublicDataInputError(`indicator must be one of ${Object.keys(INDICATORS).join(', ')}, or a World Bank code such as "NY.GDP.MKTP.CD"`);
		}
		const countries = parseCountries(args?.countries);
		const years = int(args?.years, 1, 1, 10);
		const { status, data } = await getJson(
			// The country separator is a semicolon, which must travel encoded.
			`https://api.worldbank.org/v2/country/${countries.join('%3B')}/indicator/${code}?format=json&mrnev=${years}&per_page=${countries.length * years}`,
			// The World Bank API regularly takes several seconds on a cold query.
			{ name: 'worldbank:indicator', timeoutMs: 14_000 },
		);
		// A bad country or indicator comes back as HTTP 200 with a message object.
		const rejected = Array.isArray(data) && data[0]?.message;
		if (status !== 200 || rejected) {
			throw new PublicDataInputError('The World Bank does not recognise that indicator code or one of those country codes');
		}
		const rows = Array.isArray(data?.[1]) ? data[1] : [];
		const byCountry = new Map();
		for (const row of rows) {
			if (row.value === null || row.value === undefined) continue;
			const key = row.countryiso3code || row.country?.id;
			if (!byCountry.has(key)) byCountry.set(key, { country: row.country?.value || key, code: key, values: [] });
			byCountry.get(key).values.push({ year: Number(row.date) || row.date, value: row.value });
		}
		return {
			indicator: code,
			label: rows[0]?.indicator?.value || named?.label || code,
			countries: [...byCountry.values()],
			note: byCountry.size < countries.length ? 'Some requested countries have no published value for this indicator.' : undefined,
			source: 'World Bank Open Data',
		};
	},
};

const TREASURY = 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od';
const RATE_ROWS = ['Treasury Bills', 'Treasury Notes', 'Treasury Bonds', 'Total Marketable', 'Total Interest-bearing Debt'];

export const usNationalDebt = {
	name: 'us_national_debt',
	title: 'US national debt',
	vendor: 'US Department of the Treasury',
	hosts: ['api.fiscaldata.treasury.gov'],
	summary: 'The US national debt to the penny as the Treasury last reported it, its recent change, and the average interest rate the government pays.',
	description:
		'Read the US national debt straight from the Treasury: total public debt outstanding to the penny, the split between debt held by the public and intragovernmental holdings, the change over the requested number of business days, and the average interest rate on Treasury bills, notes and bonds. Use this when someone asks how large the US debt is, how fast it is growing, or what the government pays to borrow.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		properties: {
			days: { type: 'integer', description: 'Business days of history to compare against, 1 to 250. Defaults to 30.' },
		},
	},
	async run(args) {
		const days = int(args?.days, 30, 1, 250);
		const [debt, rates] = await Promise.all([
			getJson(`${TREASURY}/debt_to_penny?sort=-record_date&page%5Bsize%5D=${days + 1}`, { name: 'treasury:debt' }),
			getJson(`${TREASURY}/avg_interest_rates?sort=-record_date&page%5Bsize%5D=20`, { name: 'treasury:rates' }).catch(() => null),
		]);
		const rows = debt.status === 200 ? debt.data?.data || [] : [];
		if (!rows.length) throw new Error('treasury: no debt records returned');
		const latest = rows[0];
		const earliest = rows[rows.length - 1];
		const total = Number(latest.tot_pub_debt_out_amt);
		const before = Number(earliest.tot_pub_debt_out_amt);
		const rateRows = rates?.status === 200 ? rates.data?.data || [] : [];
		const rateDate = rateRows[0]?.record_date || null;
		return {
			asOf: latest.record_date,
			totalDebtUsd: total,
			heldByPublicUsd: Number(latest.debt_held_public_amt),
			intragovernmentalUsd: Number(latest.intragov_hold_amt),
			change:
				rows.length > 1
					? {
							since: earliest.record_date,
							businessDays: rows.length - 1,
							amountUsd: Math.round((total - before) * 100) / 100,
							percent: before ? Math.round(((total - before) / before) * 1e4) / 100 : null,
						}
					: null,
			averageInterestRates: rateDate
				? {
						asOf: rateDate,
						percent: Object.fromEntries(
							rateRows
								.filter((r) => r.record_date === rateDate && RATE_ROWS.includes(r.security_desc))
								.map((r) => [r.security_desc, Number(r.avg_interest_rate_amt)]),
						),
					}
				: null,
			source: 'US Treasury Fiscal Data',
		};
	},
};

const CURRENCY_RE = /^[A-Za-z]{3}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseCurrencies(value) {
	const list = (Array.isArray(value) ? value : String(value ?? '').split(/[,;\s]+/)).map((c) => text(c, 8).toUpperCase()).filter(Boolean);
	if (list.length > 20) throw new PublicDataInputError('ask for at most 20 currencies at a time');
	for (const code of list) {
		if (!CURRENCY_RE.test(code)) throw new PublicDataInputError(`"${clip(code, 20)}" is not a three-letter currency code such as "EUR"`);
	}
	return [...new Set(list)];
}

export const fxRates = {
	name: 'fx_rates',
	title: 'Currency exchange rates',
	vendor: 'European Central Bank',
	hosts: ['api.frankfurter.dev'],
	summary: 'European Central Bank reference exchange rates for about 30 major currencies, today or on any date since 1999, with amount conversion.',
	description:
		'Read European Central Bank reference exchange rates between national currencies (USD, EUR, JPY, GBP and about 30 more), served by the Frankfurter API. Give an amount to convert it, and a date for a historical rate back to 1999. Rates are set once per working day, so this is a reference rate and not a live trading quote. Use this when someone asks what an amount is worth in another currency, or what an exchange rate was on a past date. It covers national currencies only.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		properties: {
			base: { type: 'string', description: 'Currency to convert from, as a three-letter code. Defaults to "USD".' },
			symbols: { type: 'array', items: { type: 'string' }, description: 'Currencies to convert to, for example ["EUR", "JPY"]. Omit for every supported currency.' },
			amount: { type: 'number', description: 'Amount of the base currency to convert. Defaults to 1.' },
			date: { type: 'string', description: 'Historical date as YYYY-MM-DD. Omit for the latest rate.' },
		},
	},
	async run(args) {
		const base = text(args?.base, 8).toUpperCase() || 'USD';
		if (!CURRENCY_RE.test(base)) throw new PublicDataInputError('base must be a three-letter currency code such as "USD"');
		const symbols = parseCurrencies(args?.symbols).filter((s) => s !== base);
		const amount = args?.amount === undefined || args?.amount === null || args?.amount === '' ? 1 : Number(args.amount);
		if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12) throw new PublicDataInputError('amount must be a positive number');
		const date = text(args?.date, 12);
		if (date && (!DATE_RE.test(date) || Number.isNaN(Date.parse(date)))) throw new PublicDataInputError('date must be YYYY-MM-DD');
		if (date && date < '1999-01-04') throw new PublicDataInputError('rates start on 1999-01-04');
		const url =
			`https://api.frankfurter.dev/v1/${date || 'latest'}?base=${base}&amount=${amount}` + (symbols.length ? `&symbols=${symbols.join(',')}` : '');
		const { status, data } = await getJson(url, { name: 'frankfurter:rates' });
		if (status !== 200 || !data?.rates) {
			throw new PublicDataInputError('One of those currency codes is not published by the European Central Bank. Major national currencies only.');
		}
		return {
			base: data.base,
			amount: data.amount,
			rateDate: data.date,
			rates: data.rates,
			note: date && data.date !== date ? `No rate was set on ${date}; this is the previous working day.` : undefined,
			source: 'European Central Bank reference rates, via Frankfurter',
		};
	},
};

const STORE_KINDS = {
	app: { param: 'entity=software', label: 'apps' },
	podcast: { param: 'media=podcast', label: 'podcasts' },
};

export const appStoreSearch = {
	name: 'app_store_search',
	title: 'Apple App Store search',
	vendor: 'Apple',
	hosts: ['itunes.apple.com'],
	summary: 'Search the Apple App Store for apps (rating, review count, price, version, last update) or Apple Podcasts for shows.',
	description:
		'Search the Apple App Store for iPhone and iPad apps, or Apple Podcasts for shows. Apps return developer, category, star rating, number of ratings, price, current version and its release date. Podcasts return the publisher, genre, episode count and feed. Use this when someone asks how an app is rated, who makes it, when it was last updated, or wants to find a podcast.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['query'],
		properties: {
			query: { type: 'string', description: 'App or podcast name, or keywords.' },
			kind: { type: 'string', enum: ['app', 'podcast'], description: 'What to search. Defaults to app.' },
			country: { type: 'string', description: 'Two-letter storefront country code. Defaults to "us".' },
			limit: { type: 'integer', description: 'How many results to return, 1 to 10. Defaults to 5.' },
		},
	},
	async run(args) {
		const query = text(args?.query, 200);
		if (!query) throw new PublicDataInputError('query is required');
		const kind = args?.kind === 'podcast' ? 'podcast' : 'app';
		const country = text(args?.country, 4).toLowerCase() || 'us';
		if (!/^[a-z]{2}$/.test(country)) throw new PublicDataInputError('country must be a two-letter storefront code such as "us"');
		const limit = int(args?.limit, 5, 1, 10);
		const { status, data } = await getJson(
			`https://itunes.apple.com/search?term=${encodeURIComponent(query)}&${STORE_KINDS[kind].param}&limit=${limit}&country=${country}`,
			{ name: 'apple:itunes-search' },
		);
		if (status !== 200) throw new PublicDataInputError(`Apple has no storefront for country "${country}"`);
		const rows = (data?.results || []).slice(0, limit);
		return {
			query,
			kind,
			country,
			results:
				kind === 'app'
					? rows.map((a) => ({
							name: a.trackName,
							developer: a.sellerName || a.artistName || null,
							category: a.primaryGenreName || null,
							rating: typeof a.averageUserRating === 'number' ? Math.round(a.averageUserRating * 100) / 100 : null,
							ratings: a.userRatingCount ?? null,
							price: a.formattedPrice || null,
							version: a.version || null,
							updatedAt: a.currentVersionReleaseDate || null,
							ageRating: a.contentAdvisoryRating || null,
							bundleId: a.bundleId || null,
							url: String(a.trackViewUrl || '').replace(/\?uo=\d+$/, '') || null,
						}))
					: rows.map((p) => ({
							name: p.collectionName,
							publisher: p.artistName || null,
							genre: p.primaryGenreName || null,
							episodes: p.trackCount ?? null,
							latestEpisodeAt: p.releaseDate || null,
							feed: p.feedUrl || null,
							url: String(p.collectionViewUrl || '').replace(/\?uo=\d+$/, '') || null,
						})),
			source: 'Apple iTunes Search API',
		};
	},
};

export const economyTools = [worldBankIndicator, usNationalDebt, fxRates, appStoreSearch];
