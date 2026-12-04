// The Hub's domain model: which destination belongs to which domain.
//
// The site menu (public/nav-data.js) groups destinations by where they sit in
// the header (Build, Discover, Launch, Learn). The Hub groups them by what a
// visitor came to do: 3D, AI agents, trading, markets, DeFi, wallet, play. This
// module is the one place that mapping lives; the menu itself stays the source
// of truth for titles, links, descriptions and badges, and is read at runtime.
//
// A destination resolves to a (domain, group) in this order, first match wins:
//   1. its exact path is pinned in a group's `paths`
//   2. its menu section ("Group/Section") is listed in a group's `sections`
//   3. FALLBACK, so a brand-new menu section still shows up in the Hub
//
// `tests/hub.test.js` runs this against the real menu: every destination must
// land in a real group, no group may be empty, and nothing may hit the
// fallback. When that last check fails, add the new section to a group here.

export const FALLBACK = { domain: 'explore', group: 'More' };

export const DOMAINS = [
	{
		id: 'create',
		label: '3D',
		title: '3D studio',
		icon: 'cube',
		blurb: 'Generate, capture, rig and animate 3D models and avatars.',
		start: '/create',
		groups: [
			{ label: 'Start', paths: ['/create', '/mine'] },
			{ label: 'Generate and edit', sections: ['Build/3D & avatars'] },
			{ label: 'Capture', sections: ['Build/Capture & advanced'] },
			{
				label: 'Libraries',
				paths: ['/creations', '/gallery', '/character-library', '/objects', '/animations', '/minted'],
			},
		],
	},
	{
		id: 'agents',
		label: 'Agents',
		title: 'AI agents',
		icon: 'brain',
		blurb: 'Build an agent, give it a body and skills, then chat, hire and team up.',
		start: '/create-agent',
		groups: [
			{ label: 'Build', paths: ['/create-agent', '/agent-studio', '/companion', '/chat', '/prompts'] },
			{ label: 'Find and hire', sections: ['Discover/Agents & worlds'], paths: ['/labor-market'] },
			{ label: 'Teams', paths: ['/teams', '/team-chat'] },
		],
	},
	{
		id: 'trade',
		label: 'Trade',
		title: 'Trade and launch',
		icon: 'taskmgr',
		blurb: 'Launch a coin on Solana, run the trading terminal and automate strategies.',
		start: '/trading',
		groups: [
			{ label: 'Terminal', sections: ['Launch/Terminal & trade'] },
			{ label: 'Launch', sections: ['Launch/Launch'] },
			{ label: 'Copy and automate', paths: ['/mirror', '/copy-coach', '/strategies', '/swarms', '/activity'] },
		],
	},
	{
		id: 'markets',
		label: 'Markets',
		title: 'Markets and intelligence',
		icon: 'radar',
		blurb: 'Live prices, screeners, news and on-chain signals.',
		start: '/markets',
		groups: [
			{ label: 'Market data', sections: ['Launch/Intelligence'] },
			{ label: 'News', paths: ['/markets/news', '/markets/digest', '/markets/archive'] },
			{
				label: 'Live feeds',
				paths: ['/pump-live', '/trades', '/trade-rooms', '/radar', '/smart-money', '/pipeline'],
			},
		],
	},
	{
		id: 'defi',
		label: 'DeFi',
		title: 'DeFi',
		icon: 'gem',
		blurb: 'Yields, protocol data, staking and chain health.',
		start: '/defi',
		groups: [
			{ label: 'Yields and protocols', paths: ['/defi', '/yields', '/fees', '/dex-volumes', '/stablecoins'] },
			{ label: 'Stake and back', paths: ['/vaults', '/reputation/market'] },
			{ label: 'Chains and safety', paths: ['/chains', '/gas', '/hacks', '/atomic'] },
		],
	},
	{
		id: 'wallet',
		label: 'Wallet',
		title: 'Wallet and payments',
		icon: 'wallet',
		blurb: 'Your portfolio, credits, payments and the $THREE economy.',
		start: '/portfolio',
		groups: [
			{
				label: 'Your money',
				sections: ['Learn/Payments'],
				paths: ['/portfolio', '/receipts', '/airdrops', '/claim-wallet'],
			},
			{ label: '$THREE and the economy', sections: ['Discover/Money & social'], paths: ['/ca2x402'] },
		],
	},
	{
		id: 'play',
		label: 'Play',
		title: 'Play and compete',
		icon: 'play',
		blurb: 'Worlds to walk through, arenas to enter and leaderboards to climb.',
		start: '/play',
		groups: [
			{ label: 'Worlds', paths: ['/play', '/play/economy', '/play/solver', '/crews'] },
			{ label: 'Compete', sections: ['Launch/Compete & earn'], paths: ['/compete', '/clash'] },
		],
	},
	{
		id: 'explore',
		label: 'Explore',
		title: 'Explore three.ws',
		icon: 'compass',
		blurb: 'Search, trending work, the guided tour and what the platform is.',
		start: '/everything',
		groups: [
			{ label: 'Start here', sections: ['Discover/Start here'], paths: ['/apps'] },
			{ label: 'About the platform', paths: ['/experiments', '/analytics', '/why-three-ws', '/symphony'] },
			{ label: FALLBACK.group },
		],
	},
	{
		id: 'dev',
		label: 'Build',
		title: 'Developers',
		icon: 'code',
		blurb: 'Docs, tutorials, APIs, SDKs and MCP tools.',
		start: '/docs',
		groups: [
			{ label: 'Learn', sections: ['Learn/Learn'] },
			{ label: 'APIs and SDKs', sections: ['Learn/Developers'] },
		],
	},
];

const PATH_INDEX = new Map();
const SECTION_INDEX = new Map();
for (const d of DOMAINS) {
	for (const g of d.groups) {
		const target = { domain: d.id, group: g.label };
		for (const p of g.paths || []) PATH_INDEX.set(p, target);
		for (const s of g.sections || []) SECTION_INDEX.set(s, target);
	}
}

/** The pathname of a same-site href, without query, hash or trailing slash. */
export function pathOnly(href) {
	const p = String(href || '').split(/[?#]/)[0];
	return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

/** Where a destination lives. `sectionKey` is "Menu group/Menu section". */
export function classify(href, sectionKey) {
	return PATH_INDEX.get(pathOnly(href)) || SECTION_INDEX.get(sectionKey) || FALLBACK;
}

export function domainById(id) {
	return DOMAINS.find((d) => d.id === id) || null;
}

const INTERNAL = /^\/(?!\/)/;

/**
 * Flatten the menu into Hub destinations. External links and duplicates are
 * dropped; `fallback: true` marks an item no group claimed.
 */
export function buildCatalog(navGroups) {
	const out = [];
	const seen = new Set();
	for (const g of navGroups || []) {
		const columns = g.columns || (g.items ? [{ label: g.label, items: g.items }] : []);
		for (const c of columns) {
			const sectionKey = `${g.label}/${c.label}`;
			for (const it of c.items || []) {
				if (!it || typeof it.href !== 'string' || !INTERNAL.test(it.href) || !it.title) continue;
				if (seen.has(it.href)) continue;
				seen.add(it.href);
				const where = classify(it.href, sectionKey);
				out.push({
					href: it.href,
					title: String(it.title),
					desc: String(it.desc || ''),
					badge: it.badge ? String(it.badge) : '',
					advanced: it.tier === 'advanced',
					sectionKey,
					domain: where.domain,
					group: where.group,
					fallback: where === FALLBACK,
				});
			}
		}
	}
	return out;
}

/** One domain's destinations as ordered, non-empty groups. */
export function groupsFor(catalog, domainId) {
	const d = domainById(domainId);
	if (!d) return [];
	return d.groups
		.map((g) => ({ label: g.label, items: catalog.filter((it) => it.domain === domainId && it.group === g.label) }))
		.filter((g) => g.items.length);
}

/**
 * Rank destinations for a search. Title prefix beats word prefix beats title
 * substring beats path beats description; every term must match somewhere.
 */
export function searchCatalog(query, items, limit = 12) {
	const terms = String(query || '')
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean);
	if (!terms.length) return [];
	const scored = [];
	items.forEach((it, i) => {
		const title = it.title.toLowerCase();
		const words = title.split(/[\s/\-_.&,]+/);
		const path = it.href.toLowerCase();
		const desc = (it.desc || '').toLowerCase();
		let total = 0;
		for (const t of terms) {
			let s = 0;
			if (title === t) s = 100;
			else if (title.startsWith(t)) s = 80;
			else if (words.some((w) => w.startsWith(t))) s = 60;
			else if (title.includes(t)) s = 40;
			else if (path.includes(t)) s = 25;
			else if (desc.includes(t)) s = 10;
			if (!s) return;
			total += s;
		}
		scored.push({ it, total, i });
	});
	scored.sort((a, b) => b.total - a.total || a.i - b.i);
	return scored.slice(0, limit).map((r) => r.it);
}

/**
 * Turn the site-wide feature index (/features.json) into extra search targets:
 * every product page the menu does not already list. Pages with no goal
 * (articles, legal, machine-readable files) and sign-in-walled pages stay out.
 */
export function extraPages(features, catalog) {
	const have = new Set(catalog.map((it) => pathOnly(it.href)));
	const out = [];
	for (const s of features?.sections || []) {
		for (const p of s.pages || []) {
			if (!p || !p.job || typeof p.path !== 'string' || !INTERNAL.test(p.path)) continue;
			if (p.path === '/' || have.has(pathOnly(p.path))) continue;
			have.add(pathOnly(p.path));
			out.push({ href: p.path, title: String(p.title || p.path), desc: String(p.description || ''), badge: '', added: p.added || '', page: true });
		}
	}
	return out;
}
