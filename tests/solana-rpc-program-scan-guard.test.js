// /api/solana-rpc refuses every getProgramAccounts except the one bounded
// shape the pump dashboard sends.
//
// The bug this pins: the guard accepted any getProgramAccounts that carried
// at least one memcmp filter. A memcmp is only a bound when it pins something
// selective; `{ memcmp: { offset: 0, bytes: '1' } }` matches every account,
// so an anonymous caller could run a full scan of the SPL Token program (or
// any program) through the keyed upstream and burn the paid RPC quota. Only
// one client uses this method through the proxy (pages/pump-dashboard.html:
// the bonding-curve probe on the pump program, a memcmp on the mint at offset
// 30 and a one-byte data slice), so the guard now admits exactly that shape.

import { describe, it, expect } from 'vitest';
import { rejectReason } from '../api/solana-rpc.js';

const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

const gpa = (program, opts) => ({ jsonrpc: '2.0', id: 1, method: 'getProgramAccounts', params: [program, opts] });
const dashboardOpts = () => ({ filters: [{ memcmp: { offset: 30, bytes: MINT } }], dataSlice: { offset: 0, length: 1 } });

describe('getProgramAccounts through the public RPC proxy', () => {
	it('admits the pump dashboard bonding-curve probe', () => {
		expect(rejectReason(gpa(PUMP, dashboardOpts()))).toBeNull();
		expect(rejectReason(gpa(PUMP, { ...dashboardOpts(), encoding: 'base64', commitment: 'confirmed' }))).toBeNull();
	});

	it('refuses a match-everything memcmp on another program', () => {
		expect(rejectReason(gpa(TOKEN, { filters: [{ memcmp: { offset: 0, bytes: '1' } }] }))).toBe('unbounded_scan');
	});

	it('refuses a weak memcmp on the pump program', () => {
		expect(rejectReason(gpa(PUMP, { filters: [{ memcmp: { offset: 30, bytes: '1' } }], dataSlice: { offset: 0, length: 1 } }))).toBe('unbounded_scan');
		expect(rejectReason(gpa(PUMP, { filters: [{ memcmp: { offset: 0, bytes: MINT } }], dataSlice: { offset: 0, length: 1 } }))).toBe('unbounded_scan');
	});

	it('refuses the probe shape without the data slice, or with a large one', () => {
		expect(rejectReason(gpa(PUMP, { filters: [{ memcmp: { offset: 30, bytes: MINT } }] }))).toBe('unbounded_scan');
		expect(rejectReason(gpa(PUMP, { ...dashboardOpts(), dataSlice: { offset: 0, length: 100000 } }))).toBe('unbounded_scan');
	});

	it('refuses a bare scan and a dataSize-only filter', () => {
		expect(rejectReason(gpa(PUMP, undefined))).toBe('unbounded_scan');
		expect(rejectReason(gpa(PUMP, { filters: [{ dataSize: 165 }] }))).toBe('unbounded_scan');
	});
});
