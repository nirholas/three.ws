import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { orderLocation, orderNumber, orderPort, parseArgs, pickOrders, sessionPrompt } from '../scripts/work-orders.mjs';

const FILES = [
	'977-plan-longcat-gpu-host.md',
	'110-forge-hardening-10-lane-failover-and-breakers.md',
	'184-forge-hardening-84-undeployed-fixes-and-deploy-readiness.md',
	'200-twin-00-foundation.md',
	'README.md',
	'notes-on-the-queue.md',
	'102-forge-hardening-02-throttle-honesty-on-page.md',
];

describe('orderNumber', () => {
	it('reads the three-digit prefix of an order file', () => {
		expect(orderNumber('184-forge-hardening-84-undeployed-fixes.md')).toBe(184);
	});

	it('returns null for files that are not orders', () => {
		expect(orderNumber('README.md')).toBeNull();
		expect(orderNumber('12-too-short.md')).toBeNull();
		expect(orderNumber('184-no-extension')).toBeNull();
	});
});

describe('orderPort', () => {
	it('matches the port the forge-hardening orders name for themselves (4100 plus the campaign number)', () => {
		expect(orderPort('110-forge-hardening-10-lane-failover-and-breakers.md')).toBe(4110);
		expect(orderPort('187-forge-hardening-87-anything.md')).toBe(4187);
	});

	it('gives every order its own port', () => {
		const ports = FILES.filter((f) => orderNumber(f) !== null).map(orderPort);
		expect(new Set(ports).size).toBe(ports.length);
	});
});

describe('pickOrders', () => {
	it('runs orders in filename order and ignores files that are not orders', () => {
		expect(pickOrders(FILES).map(orderNumber)).toEqual([102, 110, 184, 200, 977]);
	});

	it('puts the --first orders ahead, in the order they were given', () => {
		expect(pickOrders(FILES, { first: [184, 977] }).map(orderNumber)).toEqual([184, 977, 102, 110, 200]);
	});

	it('holds the --last orders until nothing else is waiting', () => {
		expect(pickOrders(FILES, { first: [977], last: [102] }).map(orderNumber)).toEqual([977, 110, 184, 200, 102]);
	});

	it('leaves out an order that is already running', () => {
		const running = new Set(['102-forge-hardening-02-throttle-honesty-on-page.md']);
		expect(pickOrders(FILES, { running }).map(orderNumber)).toEqual([110, 184, 200, 977]);
	});

	it('parks an order once it has used its attempts', () => {
		const attempts = { '110-forge-hardening-10-lane-failover-and-breakers.md': 2, '200-twin-00-foundation.md': 1 };
		expect(pickOrders(FILES, { attempts, maxAttempts: 2 }).map(orderNumber)).toEqual([102, 184, 200, 977]);
	});

	it('honours --skip and --only', () => {
		expect(pickOrders(FILES, { skip: [184] }).map(orderNumber)).toEqual([102, 110, 200, 977]);
		expect(pickOrders(FILES, { only: [200, 102] }).map(orderNumber)).toEqual([102, 200]);
	});

	it('includes the 900 band, which Evolve leaves alone', () => {
		expect(pickOrders(FILES).map(orderNumber)).toContain(977);
	});
});

describe('orderLocation', () => {
	let root;
	afterEach(() => root && rmSync(root, { recursive: true, force: true }));

	it('reports where the order file is now', () => {
		root = mkdtempSync(path.join(os.tmpdir(), 'work-orders-'));
		for (const dir of ['incomplete', 'awaiting-owner', 'archive']) mkdirSync(path.join(root, 'prompts', dir), { recursive: true });
		writeFileSync(path.join(root, 'prompts/incomplete/110-a.md'), '');
		writeFileSync(path.join(root, 'prompts/awaiting-owner/111-b.md'), '');
		writeFileSync(path.join(root, 'prompts/archive/112-c.md'), '');
		expect(orderLocation('110-a.md', root)).toBe('incomplete');
		expect(orderLocation('111-b.md', root)).toBe('awaiting-owner');
		expect(orderLocation('112-c.md', root)).toBe('archive');
		expect(orderLocation('113-d.md', root)).toBe('missing');
	});
});

describe('sessionPrompt', () => {
	it('names the order, the attempt and all three ways an order ends', () => {
		const prompt = sessionPrompt('110-forge-hardening-10-lane-failover-and-breakers.md', 2, 2);
		expect(prompt).toContain('prompts/incomplete/110-forge-hardening-10-lane-failover-and-breakers.md');
		expect(prompt).toContain('attempt 2 of 2');
		expect(prompt).toContain('prompts/archive/');
		expect(prompt).toContain('prompts/awaiting-owner/');
		expect(prompt).toContain('Runner status');
	});
});

describe('parseArgs', () => {
	it('defaults to four sessions, no deadline and the whole queue', () => {
		expect(parseArgs([])).toEqual({ concurrency: 4, hours: Infinity, first: [], last: [], only: [], skip: [] });
	});

	it('reads the order lists as numbers', () => {
		const args = parseArgs(['--concurrency', '6', '--first', '184,102', '--last', '452', '--skip', '451', '--only', '110, 111', '--hours', '5']);
		expect(args).toEqual({ concurrency: 6, hours: 5, first: [184, 102], last: [452], only: [110, 111], skip: [451] });
	});

	it('refuses values that would silently run the wrong thing', () => {
		expect(() => parseArgs(['--concurrency', '0'])).toThrow(/--concurrency/);
		expect(() => parseArgs(['--concurrency', 'many'])).toThrow(/--concurrency/);
		expect(() => parseArgs(['--hours', '0'])).toThrow(/--hours/);
		expect(() => parseArgs(['--first', '184,forge'])).toThrow(/three digits/);
	});
});
