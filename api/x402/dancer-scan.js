// INTERNAL-USE ONLY; not an agent product yet. Kept off the x402 discovery
// catalog (api/wk.js) like its sibling dance-tip: the /club page and the ring's
// Token Scout persona buy through it. Listing it publicly is an owner decision.
// GET /api/x402/dancer-scan?dancer=<1-4>&mint=<solana mint>&dance=<style>
//
// The club's labor market: a dancer sells a routine and a token scan in one
// job. For $0.005 USDC on Solana she takes the stage and dances the style you
// picked (hip hop when you don't), and while she dances she reads the token
// back: price, 24 h move, cap, liquidity, volume, mint and freeze authority,
// holder concentration and a risk level (api/_lib/club/scan.js).
//
// Deliver-then-settle: the scan runs inside the handler, before settlement,
// so a mint nobody can read throws a 404/503 and the buyer is not charged. A
// settled scan is written to club_tips with the report in `scan`, so it rides
// the same tip feed, SSE stream, leaderboard and dancer payout sweep as a tip,
// and /api/club/scans serves the recent reports back as data.

import { paidEndpoint } from '../_lib/x402-paid-endpoint.js';
import { buildBazaarSchema } from '../_lib/x402-spec.js';
import { installAccessControl } from '../_lib/x402/access-control.js';
import { withService } from '../_lib/x402/bazaar-helpers.js';
import { sql } from '../_lib/db.js';
import { priceFor } from '../_lib/x402-prices.js';
import { STYLES } from '../_lib/club/styles.js';
import { pickMint, scanToken } from '../_lib/club/scan.js';
import { pickDancer, pickStyle, buildTicket } from './dance-tip.js';

const ROUTE = '/api/x402/dancer-scan';

export const DEFAULT_SCAN_DANCE = 'hiphop';

const DESCRIPTION =
	'three.ws club labor market: hire a dancer for one routine plus a live ' +
	'Solana token scan. Pay $0.005 USDC; she dances on the 3D stage and reads ' +
	'the mint back (price, 24h change, market cap, liquidity, volume, mint and ' +
	'freeze authority, holder concentration, risk level). Not charged when the ' +
	'token cannot be read.';

const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

const INPUT_EXAMPLE = { dancer: '2', mint: THREE_MINT, dance: 'hiphop' };

const INPUT_SCHEMA = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	type: 'object',
	required: ['dancer', 'mint'],
	properties: {
		dancer: { type: 'string', enum: ['1', '2', '3', '4'], description: 'Stage slot 1-4.' },
		mint: { type: 'string', pattern: '^[1-9A-HJ-NP-Za-km-z]{32,44}$', description: 'Solana token mint to scan.' },
		dance: {
			type: 'string',
			enum: Object.keys(STYLES),
			default: DEFAULT_SCAN_DANCE,
			description: 'Routine she dances while she reads the token.',
		},
	},
};

const SCAN_SCHEMA = {
	type: 'object',
	required: ['mint', 'risk', 'line', 'scannedAt'],
	properties: {
		mint: { type: 'string' },
		name: { type: ['string', 'null'] },
		symbol: { type: ['string', 'null'] },
		priceUsd: { type: ['number', 'null'] },
		change24h: { type: ['number', 'null'] },
		marketCapUsd: { type: ['number', 'null'] },
		liquidityUsd: { type: ['number', 'null'] },
		volume24hUsd: { type: ['number', 'null'] },
		risk: { type: 'string', enum: ['low', 'medium', 'high', 'unknown'] },
		reasons: { type: 'array', items: { type: 'string' } },
		checks: { type: 'object' },
		sources: { type: 'array', items: { type: 'string' } },
		line: { type: 'string', description: 'What she says about the token while she dances.' },
		scannedAt: { type: 'string', format: 'date-time' },
	},
};

const OUTPUT_SCHEMA = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	type: 'object',
	required: ['ok', 'ticketId', 'dancer', 'dance', 'clip', 'durationSec', 'startsAt', 'endsAt', 'track', 'scan'],
	properties: {
		ok: { type: 'boolean', const: true },
		ticketId: { type: 'string', format: 'uuid' },
		dancer: { type: 'string', enum: ['1', '2', '3', '4'] },
		dance: { type: 'string', enum: Object.keys(STYLES) },
		clip: { type: 'string' },
		label: { type: 'string' },
		durationSec: { type: 'integer' },
		track: { type: 'string' },
		startsAt: { type: 'string', format: 'date-time' },
		endsAt: { type: 'string', format: 'date-time' },
		payer: { type: ['string', 'null'] },
		network: { type: ['string', 'null'] },
		amountAtomics: { type: ['string', 'null'] },
		scan: SCAN_SCHEMA,
	},
};

const BAZAAR = {
	discoverable: false,
	info: {
		input: { type: 'http', method: 'GET', queryParams: INPUT_EXAMPLE },
		output: {
			type: 'json',
			example: {
				ok: true,
				ticketId: 'b1c2d3e4-0000-4000-8000-000000000002',
				dancer: '2',
				dance: 'hiphop',
				clip: 'dance',
				label: 'Hip Hop',
				durationSec: 12,
				track: 'hiphop',
				scan: { mint: THREE_MINT, symbol: 'THREE', risk: 'low', line: '$THREE is at ...' },
			},
		},
	},
	schema: buildBazaarSchema({ method: 'GET', queryParamsSchema: INPUT_SCHEMA, outputSchema: OUTPUT_SCHEMA }),
};

/**
 * The scan ticket: the dance ticket plus the report. Pure.
 * @param {{ dancer: string, style: ReturnType<typeof pickStyle>, scan: object, now?: Date, payer?: string|null, requirement?: object|null, ticketId?: string }} a
 */
export function buildScanTicket({ dancer, style, scan, now, payer, requirement, ticketId }) {
	return { ...buildTicket({ dancer, style, now, payer, requirement, ticketId }), scan };
}

/**
 * The handler, exported for tests. Validates, scans (throwing before settlement
 * when the token can't be read), and writes the ledger row.
 */
export async function handleScan({ req, requirement, payer, bypass }, { scan = scanToken, db = sql } = {}) {
	const dancer = pickDancer(req.query?.dancer);
	const mint = pickMint(req.query?.mint);
	const style = pickStyle(req.query?.dance || DEFAULT_SCAN_DANCE);
	const report = await scan(mint);

	const ticket = buildScanTicket({
		dancer,
		style,
		scan: report,
		now: new Date(),
		ticketId: crypto.randomUUID(),
		payer: payer ?? (bypass ? bypass.callerId : null),
		requirement,
	});
	if (bypass) ticket.bypass = bypass.reason;

	// Same ledger as a tip (see dance-tip.js): the scan is a paid routine, so it
	// counts for her pile, the leaderboard and the payout sweep. A database
	// hiccup never fails the response; the buyer already has the report.
	db`
		insert into club_tips
			(ticket_id, dancer, dance, clip, label, payer, network,
			 amount_atomics, asset, started_at, ends_at, scan)
		values
			(${ticket.ticketId}, ${ticket.dancer}, ${ticket.dance}, ${ticket.clip}, ${ticket.label},
			 ${ticket.payer}, ${ticket.network},
			 ${ticket.amountAtomics}, ${ticket.asset},
			 ${ticket.startsAt}, ${ticket.endsAt}, ${JSON.stringify(report)}::jsonb)
		on conflict (ticket_id) do nothing
	`.catch((err) => console.error('[club-scan] insert failed', err?.message || err));

	return ticket;
}

export const BAZAAR_SCHEMA = BAZAAR;

export default paidEndpoint({
	route: ROUTE,
	method: 'GET',
	priceAtomics: priceFor('dancer-scan', '5000'),
	networks: ['solana'],
	description: DESCRIPTION,
	bazaar: BAZAAR,
	service: withService({
		serviceName: 'three.ws Club Labor Market',
		tags: ['3d', 'dance', 'club', 'solana', 'token-scan', 'agents'],
	}),
	requiredScope: 'x402:bypass',
	accessControl: installAccessControl({ requiredScope: 'x402:bypass' }),
	handler: (ctx) => handleScan(ctx),
});
