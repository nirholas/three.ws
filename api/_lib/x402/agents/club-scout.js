// @ts-check
// api/_lib/x402/agents/club-scout.js
//
// Persona: the Token Scout, the agent side of the /club labor market.
//
// A platform agent that hires the club's dancers for data. Every so often it
// walks in, picks a dancer, and buys a routine plus a live token scan
// (/api/x402/dancer-scan): she dances on the stage for everyone in the room and
// hands back the token's market and safety read, which lands in club_tips.scan
// and is served at /api/club/scans. That is the loop the club runs on: an
// agent pays a dancer over x402, the dancer does the work, and the data she
// returns feeds the platform.
//
// What it scans: the platform's own coin, $THREE, and coins people launched
// through three.ws (pump_agent_mints, read at runtime; no third-party mint is
// written here). Every scan is a fresh read of a token the platform cares about.
//
// Money: USDC only, paid from the scout's custodial ring wallet to the ring
// treasury (the club's takings), recycled to its float by ring-rebalance. Tight
// on purpose: a $0.50 daily ceiling and one scan roughly every SCOUT_EVERY
// ticks (about four an hour at the loop's one tick a minute). Labeled internal
// in every log row and drawn as an agent in the room, never as a person.

import { priceFor } from '../../x402-prices.js';
import { buildUrl, mulberry32 } from './persona-kit.js';

export const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

// One tick in SCOUT_EVERY acts. With the ring loop's one tick a minute this is
// about four scans an hour; the daily ceiling below is the hard bound.
export const SCOUT_EVERY = Math.max(1, Number(process.env.X402_CLUB_SCOUT_EVERY_N_TICKS || 15));

// What she dances while she reads: the free-floor styles plus the pole work,
// so an agent's job is as watchable as a person's tip.
const SCAN_DANCES = ['hiphop', 'rumba', 'capoeira', 'offabean', 'twerk', 'spin', 'combo'];

// How many recent platform launches the scout rotates through besides $THREE.
const LAUNCH_POOL = 12;

/**
 * The mints the scout may scan this tick: $THREE first, then the most recent
 * mainnet coins launched through three.ws. A database miss leaves $THREE alone.
 * @param {any} sql
 * @returns {Promise<string[]>}
 */
export async function scoutTargets(sql) {
	const out = [THREE_MINT];
	if (!sql) return out;
	try {
		const rows = await sql`
			select mint from pump_agent_mints
			where network = 'mainnet'
			order by created_at desc
			limit ${LAUNCH_POOL}
		`;
		for (const r of rows || []) {
			if (typeof r.mint === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.mint) && !out.includes(r.mint)) {
				out.push(r.mint);
			}
		}
	} catch {
		/* $THREE alone is a full plan */
	}
	return out;
}

/**
 * Pure plan for one tick given the candidate mints. Exported for tests.
 * @param {{ origin: string, seed: number, targets: string[], every?: number }} ctx
 */
export function planScout({ origin, seed, targets, every = SCOUT_EVERY }) {
	const rng = mulberry32((seed ^ 0x5c0075) >>> 0);
	if (every > 1 && Math.floor(rng() * every) !== 0) return [];
	if (!targets.length) return [];
	const dancer = String(1 + Math.floor(rng() * 4));
	const dance = SCAN_DANCES[Math.floor(rng() * SCAN_DANCES.length)];
	// $THREE half the time, a platform launch the other half when there are any.
	const mint = targets.length === 1 || rng() < 0.5
		? targets[0]
		: targets[1 + Math.floor(rng() * (targets.length - 1))];
	return [{
		slug: 'dancer-scan',
		url: buildUrl(origin, '/api/x402/dancer-scan', { dancer, mint, dance }),
		method: 'GET',
		body: null,
		priceAtomic: Number(priceFor('dancer-scan', '5000')),
		kind: 'service',
		memo: `club-scout:scan:${mint.slice(0, 6)}`,
	}];
}

export const persona = {
	id: 'club-scout',
	label: 'Token Scout',
	kind: 'service',
	agentName: 'Ring Token Scout',
	describe: 'Hires /club dancers for a routine and a live token scan of $THREE and three.ws launches, feeding the scans back to the platform.',
	// $0.005 a scan; the daily ceiling is the hard stop on the loop.
	spendLimits: { daily_usd: 0.5, per_tx_usd: 0.01 },

	/**
	 * @param {{ origin: string, seed: number, maxBuys?: number, sql?: any }} ctx
	 */
	async plan({ origin, seed, sql }) {
		// Decide whether this tick acts before touching the database.
		if (planScout({ origin, seed, targets: [THREE_MINT] }).length === 0) return [];
		const targets = await scoutTargets(sql);
		return planScout({ origin, seed, targets });
	},
};
