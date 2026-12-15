// @vitest-environment jsdom
// The homepage's $THREE figures: live or absent, never a zero standing in for a failed read.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { accessTiles, liquidityTiles, load, spendTiles, tokenTiles } from '../src/home-three-live.js';

const html = readFileSync('pages/home.html', 'utf8');
const section = /<section class="block" id="home-three-live">[\s\S]*?<\/section>/.exec(html)[0];
const ANSWERS = {
	'/api/three-token/liquidity': { pool: 'POOL', three_amount: 150_300_000, sol_amount: 793.4, pct_of_supply: 0.1503 },
	'/api/three-token/stats': { token: { holders: 14985 }, protocol: { total_agents: 6709 } },
	'/api/three/access': { features: [{ enforced: true, required: { min_usd: 100 } }, { enforced: true, required: { min_usd: 25 } }, { enforced: false, required: { min_usd: 5 } }] },
	'/api/three/stats': { payment_count: 0, gross_atomics: '0', token: { decimals: 6 } },
};
const reader = (over = {}) => async (url) => {
	const a = { ...ANSWERS, ...over }[url];
	if (a instanceof Error) throw a;
	return a;
};
const visible = (root) =>
	Object.fromEntries([...root.querySelectorAll('[data-htl]:not([hidden])')].map((t) => [t.dataset.htl, t.querySelector('[data-htl-value]').textContent]));

let root;
beforeEach(() => {
	document.body.innerHTML = section;
	root = document.getElementById('home-three-live');
});

describe('homepage $THREE figures', () => {
	it('shows each live figure and links the pool', async () => {
		expect(await load(root, reader())).toBe(5);
		expect(visible(root)).toEqual({ unlocks: '2', locked: '150.3M', sol: '793', holders: '14,985', agents: '6,709' });
		expect(root.querySelector('[data-htl="locked"]').href).toBe('https://solscan.io/account/POOL');
		expect(root.querySelector('[data-htl="unlocks"] [data-htl-note]').textContent).toBe('from $25 held');
	});

	it('adds the spend tile with the first settled payment, not before', async () => {
		expect(spendTiles(ANSWERS['/api/three/stats'])).toEqual({});
		await load(root, reader({ '/api/three/stats': { payment_count: 1, gross_atomics: '1800000000', token: { decimals: 6 } } }));
		expect(visible(root).spent).toBe('1,800');
		expect(root.querySelector('[data-htl="spent"] [data-htl-note]').textContent).toBe('1 payment');
	});

	it('hides a tile whose source failed and keeps the rest', async () => {
		await load(root, reader({ '/api/three-token/liquidity': new Error('503') }));
		expect(Object.keys(visible(root))).toEqual(['unlocks', 'holders', 'agents']);
		expect(liquidityTiles({ three_amount: 0 })).toEqual({});
		expect(tokenTiles({ token: { holders: 0 }, protocol: {} })).toEqual({});
		expect(accessTiles(null)).toEqual({});
	});

	it('offers a retry when nothing loaded, and recovers', async () => {
		const down = async () => { throw new Error('offline'); };
		expect(await load(root, down)).toBe(0);
		expect(root.querySelector('[data-htl-error]').hidden).toBe(false);
		expect(root.querySelector('[data-htl-grid]').hidden).toBe(true);
		expect(await load(root, reader())).toBe(5);
		expect(root.querySelector('[data-htl-error]').hidden).toBe(true);
	});

	it('is loaded by the page and has an English source for every key', () => {
		expect(html).toContain('src="/src/home-three-live.js"');
		const en = JSON.parse(readFileSync('public/locales/en.json', 'utf8')).home;
		for (const [, key] of section.matchAll(/data-i18n(?:-html)?="home\.(\w+)"/g)) expect(en[key], key).toBeTruthy();
	});
});
