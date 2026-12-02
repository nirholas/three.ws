// Wheel of Fortune server logic (W09/Task 19) — the RNG, level/cooldown/pack
// gates, and payment-settlement wiring in multiplayer/src/spin-wheel.js.
//
// game-token.js's split-payment primitives are mocked here — they make real
// Solana RPC calls and are already the exact code path the $THREE boutique
// exercises in production; this suite's job is to prove spin-wheel.js calls
// them correctly and never grants a prize without either a valid free-spin
// window or a verified on-chain payment.

import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../multiplayer/src/game-token.js', () => ({
	verifySpinPayment: vi.fn(),
	isWalletAddress: (s) => typeof s === 'string' && s.length >= 32 && s.length <= 44,
	tokenConfigured: vi.fn(() => true),
	TOKEN_DECIMALS: 6,
	TOKEN_SYMBOL: '$THREE',
}));

const gameToken = await import('../multiplayer/src/game-token.js');
const {
	WHEEL_SEGMENTS, FREE_SPIN_COOLDOWN_MS, MIN_AVG_LEVEL, PAID_SPINS_PRODUCT,
	handleSpinInfo, handleSpinFree, handleSpinPaidPrep, handleSpinPaidSettle, registerSpinHandlers,
} = await import('../multiplayer/src/spin-wheel.js');
const { newProfile, serializeProfile, restoreProfile } = await import('../multiplayer/src/economy.js');
const { WHEEL } = await import('../multiplayer/src/world-features.js');

// A profile at the wheel's exact coordinates, at (or above) the level gate so
// tests can reach the RNG/payment paths without simulating XP grinding.
function eligibleProfile() {
	const p = newProfile('acct-1');
	for (const skill of Object.keys(p.levels)) p.levels[skill] = MIN_AVG_LEVEL;
	return p;
}

function makeRoom({ profile, x = WHEEL[0].x, z = WHEEL[0].z } = {}) {
	const sent = [];
	const room = {
		state: { players: new Map([['s1', { x, z }]]) },
		econ: new Map([['s1', profile || eligibleProfile()]]),
		_spinNonces: new Map(),
		_pruneSpinNonces: vi.fn(),
		_actionOk: () => true,
		_sendInv: vi.fn(),
		_questEvent: vi.fn(),
		_persistEcon: vi.fn(),
		_announce: vi.fn(),
	};
	const client = { sessionId: 's1', send: (type, msg) => sent.push({ type, msg }) };
	return { room, client, sent };
}

beforeEach(() => { vi.clearAllMocks(); });

describe('WHEEL_SEGMENTS — the paytable the client\'s fixed-angle wheel must match', () => {
	it('has exactly 20 segments, matching spin-wheel-ui.js\'s fixed wedge count', () => {
		expect(WHEEL_SEGMENTS.length).toBe(20);
	});
	it('is uniform-odds — every segment 5%, summing to exactly 100%', () => {
		expect(WHEEL_SEGMENTS.every((s) => s.oddsPct === 5)).toBe(true);
		expect(WHEEL_SEGMENTS.reduce((n, s) => n + s.oddsPct, 0)).toBe(100);
	});
	it('every segment has a positive amount and a label', () => {
		for (const s of WHEEL_SEGMENTS) {
			expect(s.label).toBeTruthy();
			expect(s.kind === 'gold' ? s.gold : s.qty).toBeGreaterThan(0);
		}
	});
});

describe('handleSpinInfo', () => {
	it('reports position/level/cooldown truthfully', () => {
		const { room, client, sent } = makeRoom();
		handleSpinInfo(room, client);
		const info = sent[0].msg;
		expect(sent[0].type).toBe('spinInfo');
		expect(info.atWheel).toBe(true);
		expect(info.eligible).toBe(true);
		expect(info.segments.length).toBe(20);
		expect(info.minLevel).toBe(MIN_AVG_LEVEL);
	});
	it('reports not eligible and not at the wheel away from it, below level', () => {
		const { room, client, sent } = makeRoom({ profile: newProfile('acct-2'), x: 0, z: 0 });
		handleSpinInfo(room, client);
		const info = sent[0].msg;
		expect(info.atWheel).toBe(false);
		expect(info.eligible).toBe(false);
	});
});

describe('handleSpinFree — gates, in priority order', () => {
	it('denies not_at_wheel when away from the wheel, even if eligible', () => {
		const { room, client, sent } = makeRoom({ x: 0, z: 0 });
		handleSpinFree(room, client);
		expect(sent[0]).toEqual({ type: 'spinDenied', msg: { reason: 'not_at_wheel' } });
	});
	it('denies level when at the wheel but under the average-level floor', () => {
		const { room, client, sent } = makeRoom({ profile: newProfile('acct-3') });
		handleSpinFree(room, client);
		expect(sent[0].type).toBe('spinDenied');
		expect(sent[0].msg.reason).toBe('level');
		expect(sent[0].msg.avgLevel).toBe(1);
		expect(sent[0].msg.minLevel).toBe(MIN_AVG_LEVEL);
	});
	it('denies cooldown when a free spin was already used', () => {
		const profile = eligibleProfile();
		profile.nextFreeSpinAt = Date.now() + 60_000;
		const { room, client, sent } = makeRoom({ profile });
		handleSpinFree(room, client);
		expect(sent[0]).toEqual({ type: 'spinDenied', msg: { reason: 'cooldown', nextFreeSpinAt: profile.nextFreeSpinAt } });
	});
	it('denies pack_full when the pack has no room for wood, stone, or coal', () => {
		const profile = eligibleProfile();
		// Fill every slot with a non-stackable, unrelated item so nothing further fits.
		for (const s of profile.inv) { s.item = 'rod'; s.qty = 1; }
		const { room, client, sent } = makeRoom({ profile });
		handleSpinFree(room, client);
		expect(sent[0]).toEqual({ type: 'spinDenied', msg: { reason: 'pack_full' } });
	});
	// The roll is uniform over wood, stone AND coal, so "somewhere to put ONE of
	// them" is not enough: a pack whose only space is a half-full wood stack would
	// convert a stone or coal win into 1-2 cash. The gate has to hold for every
	// prize item the paytable can land on.
	it('denies pack_full when the only free space fits one prize item but not the others', () => {
		const profile = eligibleProfile();
		for (const s of profile.inv) { s.item = 'rod'; s.qty = 1; }
		// One slot holds a partial wood stack: room for wood, nowhere for stone/coal.
		profile.inv[0].item = 'wood';
		profile.inv[0].qty = 5;
		const { room, client, sent } = makeRoom({ profile });
		handleSpinFree(room, client);
		expect(sent[0]).toEqual({ type: 'spinDenied', msg: { reason: 'pack_full' } });
	});
	it('a spin that fits every prize is allowed and the prize actually lands in the pack', () => {
		const profile = eligibleProfile();
		const { room, client, sent } = makeRoom({ profile });
		const goldBefore = profile.gold;
		handleSpinFree(room, client);
		const res = sent[0].msg;
		expect(sent[0].type).toBe('spinResult');
		// Nothing was converted: the roll either paid cash or landed whole in the pack.
		expect(res.lost).toBe(0);
		expect(res.refunded).toBe(0);
		const seg = WHEEL_SEGMENTS[res.index];
		if (seg.kind === 'gold') {
			expect(profile.gold).toBe(goldBefore + seg.gold);
		} else {
			const held = profile.inv.filter((s) => s.item === seg.item).reduce((n, s) => n + s.qty, 0);
			expect(held).toBe(seg.qty);
			expect(profile.gold).toBe(goldBefore);
		}
	});
	it('grants a real prize, sets the 12h cooldown, and persists — the success path', () => {
		const profile = eligibleProfile();
		const { room, client, sent } = makeRoom({ profile });
		const before = Date.now();
		handleSpinFree(room, client);
		expect(sent[0].type).toBe('spinResult');
		expect(sent[0].msg.mode).toBe('free');
		expect(sent[0].msg.index).toBeGreaterThanOrEqual(0);
		expect(sent[0].msg.index).toBeLessThan(20);
		expect(sent[0].msg.got).toBeGreaterThan(0);
		expect(profile.nextFreeSpinAt).toBeGreaterThanOrEqual(before + FREE_SPIN_COOLDOWN_MS);
		expect(room._sendInv).toHaveBeenCalledWith(client, profile);
		expect(room._persistEcon).toHaveBeenCalledWith('s1');
	});
	it('announces the win to the room with the server-side segment label, only on a real spin', () => {
		const { room, client, sent } = makeRoom();
		handleSpinFree(room, client);
		expect(room._announce).toHaveBeenCalledTimes(1);
		expect(room._announce).toHaveBeenCalledWith(client, 'wheel', sent[0].msg.label);
		handleSpinFree(room, client);
		expect(sent[1].type).toBe('spinDenied');
		expect(room._announce).toHaveBeenCalledTimes(1);
	});
	it('a second free spin immediately after denies on cooldown (no double-grant)', () => {
		const profile = eligibleProfile();
		const { room, client, sent } = makeRoom({ profile });
		handleSpinFree(room, client);
		expect(sent[0].type).toBe('spinResult');
		handleSpinFree(room, client);
		expect(sent[1].type).toBe('spinDenied');
		expect(sent[1].msg.reason).toBe('cooldown');
	});
});

describe('roll fairness — many spins land roughly uniformly across all 20 indices', () => {
	it('every index is reachable and no index dominates over a large sample', () => {
		const counts = new Array(20).fill(0);
		const N = 4000;
		for (let i = 0; i < N; i++) {
			const profile = eligibleProfile();
			const { room, client, sent } = makeRoom({ profile });
			handleSpinFree(room, client);
			counts[sent[0].msg.index]++;
		}
		expect(counts.every((c) => c > 0)).toBe(true);
		// Expected ~200/segment; a generous band catches a real bias without being flaky.
		const expected = N / 20;
		for (const c of counts) {
			expect(c).toBeGreaterThan(expected * 0.5);
			expect(c).toBeLessThan(expected * 1.5);
		}
	});
});

describe('paid spins are a listed closed product', () => {
	it('the key the game refuses with is on the server list and the client copy', async () => {
		const { CLOSED_PRODUCTS, closedProductDetail } = await import('../api/_lib/closed-products.js');
		const { CLOSED_COPY } = await import('../src/shared/closed-product.js');
		expect(PAID_SPINS_PRODUCT).toBe('paid_spins');
		expect(CLOSED_PRODUCTS[PAID_SPINS_PRODUCT]?.page).toBe('/play');
		expect(CLOSED_COPY[PAID_SPINS_PRODUCT]?.title).toBe(CLOSED_PRODUCTS[PAID_SPINS_PRODUCT].title);
		expect(closedProductDetail(PAID_SPINS_PRODUCT).still_open).toMatch(/free spin/i);
	});
});

describe('handleSpinPaidPrep: paid spins are closed (a paid random prize is a game of chance)', () => {
	const wallet = '1'.repeat(32);
	it('refuses every paid spin with product_closed, even for an eligible player at the wheel', async () => {
		const { room, client, sent } = makeRoom();
		await handleSpinPaidPrep(room, client, { wallet });
		expect(sent).toEqual([{ type: 'spinDenied', msg: { reason: 'product_closed', product: 'paid_spins' } }]);
		expect(room._persistEcon).not.toHaveBeenCalled();
	});
	it('refuses before any gate, so nobody is told to level up or move closer to buy one', async () => {
		const away = makeRoom({ profile: newProfile('acct-4'), x: 0, z: 0 });
		await handleSpinPaidPrep(away.room, away.client, {});
		expect(away.sent[0].msg).toEqual({ reason: 'product_closed', product: 'paid_spins' });
	});
	it('reports paid spins as closed in spinInfo, with no price', () => {
		const { room, client, sent } = makeRoom();
		handleSpinInfo(room, client);
		expect(sent[0].msg.paidAvailable).toBe(false);
		expect(sent[0].msg.paidClosed).toBe(true);
		expect(sent[0].msg).not.toHaveProperty('costUsd');
	});
});

describe('handleSpinPaidSettle', () => {
	it('denies no_signature when the quote or signature is missing', async () => {
		const { room, client, sent } = makeRoom();
		await handleSpinPaidSettle(room, client, {});
		expect(sent[0]).toEqual({ type: 'spinDenied', msg: { reason: 'no_signature' } });
		expect(gameToken.verifySpinPayment).not.toHaveBeenCalled();
	});
	it('relays the verifier\'s refusal reason verbatim on a bad/underpaid/unfound payment', async () => {
		gameToken.verifySpinPayment.mockResolvedValueOnce({ ok: false, reason: 'treasury_underpaid' });
		const { room, client, sent } = makeRoom();
		await handleSpinPaidSettle(room, client, { quote: 'q', txSig: 'sig'.repeat(12) });
		expect(sent[0]).toEqual({ type: 'spinDenied', msg: { reason: 'treasury_underpaid' } });
	});
	it('grants a real prize once verified — the paid success path', async () => {
		gameToken.verifySpinPayment.mockResolvedValueOnce({ ok: true, nonce: 'nonce-1' });
		const profile = eligibleProfile();
		const { room, client, sent } = makeRoom({ profile });
		await handleSpinPaidSettle(room, client, { quote: 'q', txSig: 'sigsuccess'.repeat(4) });
		expect(gameToken.verifySpinPayment).toHaveBeenCalledWith({
			quoteToken: 'q', txSig: 'sigsuccess'.repeat(4), forAccount: profile.playerId,
		});
		expect(sent[0].type).toBe('spinResult');
		expect(sent[0].msg.mode).toBe('paid');
		expect(room._persistEcon).toHaveBeenCalledWith('s1');
		// A paid spin does NOT touch the free-spin cooldown.
		expect(profile.nextFreeSpinAt).toBe(0);
	});
	// The payment has already settled by the time this handler runs, so a pack that
	// filled up while the player was in their wallet must never cost them the spin.
	// It converts to cash and REPORTS that, rather than silently paying out a few
	// coins for a $3 spin and calling it a win.
	it('still pays out when the pack filled during the wallet round-trip, and reports the conversion', async () => {
		gameToken.verifySpinPayment.mockResolvedValueOnce({ ok: true, nonce: 'nonce-full' });
		const profile = eligibleProfile();
		for (const s of profile.inv) { s.item = 'rod'; s.qty = 1; }
		const goldBefore = profile.gold;
		const { room, client, sent } = makeRoom({ profile });
		await handleSpinPaidSettle(room, client, { quote: 'q', txSig: 'sigpackfull'.repeat(4) });
		const res = sent[0].msg;
		expect(sent[0].type).toBe('spinResult');
		const seg = WHEEL_SEGMENTS[res.index];
		if (seg.kind === 'gold') {
			expect(res.lost).toBe(0);
			expect(profile.gold).toBe(goldBefore + seg.gold);
		} else {
			// Nowhere to put it: the whole prize converted, and the result says so.
			expect(res.lost).toBe(seg.qty);
			expect(res.got).toBe(0);
			expect(res.refunded).toBeGreaterThan(0);
			expect(profile.gold).toBe(goldBefore + res.refunded);
		}
	});
	it('refuses to grant a second prize for an already-settled nonce (replay protection)', async () => {
		gameToken.verifySpinPayment.mockResolvedValue({ ok: true, nonce: 'nonce-replay' });
		const profile = eligibleProfile();
		const { room, client, sent } = makeRoom({ profile });
		await handleSpinPaidSettle(room, client, { quote: 'q', txSig: 'sigreplay1'.repeat(4) });
		expect(sent[0].type).toBe('spinResult');
		await handleSpinPaidSettle(room, client, { quote: 'q', txSig: 'sigreplay1'.repeat(4) });
		expect(sent[1]).toEqual({ type: 'spinDenied', msg: { reason: 'already_settled' } });
	});
	it('refuses the same settled payment replayed into a DIFFERENT room (cross-world replay)', async () => {
		// The guard is process-wide on purpose: the old per-room Map let one $3
		// payment roll a fresh prize in every coin world it was replayed into.
		gameToken.verifySpinPayment.mockResolvedValue({ ok: true, nonce: 'nonce-xroom' });
		const a = makeRoom({ profile: eligibleProfile() });
		const b = makeRoom({ profile: eligibleProfile() });
		await handleSpinPaidSettle(a.room, a.client, { quote: 'q', txSig: 'sigxroom01'.repeat(4) });
		expect(a.sent[0].type).toBe('spinResult');
		await handleSpinPaidSettle(b.room, b.client, { quote: 'q', txSig: 'sigxroom01'.repeat(4) });
		expect(b.sent[0]).toEqual({ type: 'spinDenied', msg: { reason: 'already_settled' } });
	});
});

describe('registerSpinHandlers', () => {
	it('registers exactly the four message types spin-wheel-ui.js sends', () => {
		const handlers = new Map();
		const room = { onMessage: (type, fn) => handlers.set(type, fn) };
		registerSpinHandlers(room);
		expect([...handlers.keys()].sort()).toEqual(['spinFree', 'spinInfo', 'spinPaidPrep', 'spinPaidSettle']);
	});
});

describe('nextFreeSpinAt persistence — must survive a reconnect (unlike the ephemeral cd map)', () => {
	it('round-trips through serializeProfile/restoreProfile', () => {
		const profile = newProfile('acct-persist');
		profile.nextFreeSpinAt = 1234567890;
		const restored = restoreProfile(serializeProfile(profile), 'acct-persist');
		expect(restored.nextFreeSpinAt).toBe(1234567890);
	});
	it('a fresh profile starts with no cooldown', () => {
		expect(newProfile('x').nextFreeSpinAt).toBe(0);
	});
	it('restoreProfile clamps a corrupt negative value to 0', () => {
		const restored = restoreProfile({ nextFreeSpinAt: -999 }, 'x');
		expect(restored.nextFreeSpinAt).toBe(0);
	});
});
