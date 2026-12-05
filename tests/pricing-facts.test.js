// The public pricing and home pages state facts that AI answers quote back to
// buyers word for word (see docs/aeo/). Each fact here is read from the code
// that enforces it, so the copy cannot drift from what the platform does:
//   - animation clip count     public/animations/manifest.json
//   - custom avatar limits     plan_quotas seed in api/_lib/schema.sql
//   - agent limit              none is enforced anywhere, so no tier may cap it
//   - platform fee             api/_lib/fee.js default (live at /api/billing/fee-info)

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { clipCountDisplay, patchClipCount } from '../scripts/lib/clip-count.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const pricing = read('pages/pricing.html');
const home = read('pages/home.html');
const manifest = JSON.parse(read('public/animations/manifest.json'));
const schema = read('api/_lib/schema.sql');
const feeSrc = read('api/_lib/fee.js');

const clipDisplay = clipCountDisplay(manifest.length);

function quota(plan) {
	const m = schema.match(new RegExp(`\\('${plan}',\\s*(\\d+),`));
	if (!m) throw new Error(`no plan_quotas row for ${plan}`);
	return Number(m[1]);
}

const feeBps = Number(feeSrc.match(/PLATFORM_FEE_BPS \?\? '(\d+)'/)[1]);
const feePct = `${(feeBps / 100).toFixed(1).replace(/\.0$/, '')}%`;

// The comparison-table row whose first cell carries the given i18n key.
function tableRow(key) {
	const m = pricing.match(new RegExp(`<td data-i18n="pricing\\.${key}">[\\s\\S]*?</tr>`));
	if (!m) throw new Error(`no table row ${key}`);
	return [...m[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1].replace(/<[^>]+>/g, '').trim());
}

describe('pricing page facts', () => {
	it('states the real animation clip count', () => {
		expect(pricing).not.toMatch(/\b200\b[^<]{0,20}animation clips/i);
		expect(pricing).toContain(`${clipDisplay} animation clips`);
		const [, free, pro] = tableRow('animation_clips');
		expect(free).toBe(clipDisplay);
		expect(pro).toContain(clipDisplay);
	});

	it('never caps agents, because no agent limit is enforced', () => {
		expect(pricing).not.toMatch(/\b1 agent\b/i);
		const [, free, pro, ent] = tableRow('agents');
		expect([free, pro, ent]).toEqual(['Unlimited', 'Unlimited', 'Unlimited']);
	});

	it('states the enforced custom avatar quotas', () => {
		const free = quota('free');
		const pro = quota('pro');
		expect(pricing).toContain(`${free} custom avatars`);
		expect(pricing).toContain(`${pro} custom avatars`);
		const [, freeCell, proCell] = tableRow('custom_avatars');
		expect(freeCell).toBe(String(free));
		expect(proCell).toBe(String(pro));
	});

	it('states the platform fee the code charges, in the table, the FAQ and its JSON-LD', () => {
		const [, free, pro] = tableRow('platform_fee');
		expect(free).toBe(feePct);
		expect(pro).toBe(feePct);
		const faq = pricing.match(/<p data-i18n="pricing\.[a-z0-9_]*">\s*Yes\. The x402 protocol[\s\S]*?<\/p>/);
		expect(faq?.[0]).toContain(feePct);
		const ld = JSON.parse(pricing.match(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema\.org","@type":"FAQPage"[\s\S]*?)<\/script>/)[1]);
		const monetize = ld.mainEntity.find((q) => /monetize/i.test(q.name));
		expect(monetize.acceptedAnswer.text).toContain(feePct);
	});
});

describe('no page promises a zero platform fee', () => {
	const zeroFee = /0% (platform )?fee|keep 100%|no platform cut|keep everything|2\.9%/i;
	it('pricing', () => expect(pricing).not.toMatch(zeroFee));
	it('home', () => expect(home).not.toMatch(zeroFee));
});

describe('clip count patcher', () => {
	it('rounds down to a tens claim with a floor of 89', () => {
		expect(clipCountDisplay(113)).toBe('110+');
		expect(clipCountDisplay(240)).toBe('240+');
		expect(clipCountDisplay(40)).toBe('89+');
	});

	it('leaves both pages unchanged at the real count', () => {
		expect(patchClipCount(pricing, clipDisplay)).toBe(pricing);
		expect(patchClipCount(home, clipDisplay)).toBe(home);
	});

	it('moves every pricing claim when the library grows', () => {
		const next = patchClipCount(pricing, '150+');
		expect(next).toContain('Default rig + 150+ animation clips');
		expect(next).toContain('150+ plus custom');
		expect(next).toMatch(/<td data-i18n="pricing\.animation_clips">Animation clips<\/td>\s*<td class="val">150\+<\/td>/);
		expect(next).not.toContain(clipDisplay + ' ');
	});
});
