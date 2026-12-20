// @vitest-environment jsdom
// /club labor market, browser side: formatting, escaping of untrusted token
// metadata, and the side-bar panel's add / totals / dedupe behaviour.

import { describe, it, expect } from 'vitest';
import {
	ClubLaborPanel, esc, fmtAtomics, fmtChange, fmtMarketUsd, isMint, payerLabel, scanCardHTML, tokenLabel, THREE_MINT,
} from '../src/club-labor.js';

const report = {
	mint: THREE_MINT, symbol: 'THREE', name: 'three.ws', priceUsd: 0.0001234, change24h: 12.34,
	marketCapUsd: 123_400, liquidityUsd: 45_600, risk: 'low', line: '$THREE is at $0.0001234.',
};

describe('formatting', () => {
	it('formats market figures compactly', () => {
		expect(fmtMarketUsd(1_234_567)).toBe('$1.23M');
		expect(fmtMarketUsd(45_600)).toBe('$45.6K');
		expect(fmtMarketUsd(0.0001234)).toBe('$0.0001234');
		expect(fmtMarketUsd(null)).toBe('-');
		expect(fmtChange(12.34)).toBe('+12.3%');
		expect(fmtChange(-4)).toBe('-4.0%');
		expect(fmtChange(undefined)).toBe('-');
		expect(fmtAtomics('5000')).toBe('$0.005');
		expect(fmtAtomics('2500000')).toBe('$2.50');
		expect(fmtAtomics(null)).toBe('$0');
	});

	it('names tokens and payers', () => {
		expect(tokenLabel(report)).toBe('$THREE');
		expect(tokenLabel({ mint: THREE_MINT })).toBe('FeMb…pump');
		expect(payerLabel({ local: true })).toBe('you');
		expect(payerLabel({ payer: THREE_MINT, agent: true })).toBe('agent FeMb…pump');
		expect(payerLabel({ payer: null })).toBe('someone');
		expect(isMint(THREE_MINT)).toBe(true);
		expect(isMint('0xabc')).toBe(false);
	});
});

describe('untrusted metadata never becomes markup', () => {
	it('escapes the symbol, name and line on the card', () => {
		const html = scanCardHTML({ ...report, symbol: '<img src=x onerror=alert(1)>', line: '"><script>x</script>' }, { who: '<b>you</b>' });
		expect(html).not.toContain('<img');
		expect(html).not.toContain('<script>');
		expect(html).not.toContain('<b>you</b>');
		expect(esc('<a href="x">')).toBe('&lt;a href=&quot;x&quot;&gt;');
	});

	it('falls back to an unknown-risk pill for an unexpected level', () => {
		expect(scanCardHTML({ ...report, risk: 'moon' }, { who: 'you' })).toContain('is-unknown');
	});
});

describe('ClubLaborPanel', () => {
	function mount() {
		const root = document.createElement('ul');
		const statsEl = document.createElement('div');
		const rescans = [];
		const panel = new ClubLaborPanel({ root, statsEl, dancerName: (id) => `Dancer ${id}`, onRescan: (m) => rescans.push(m) });
		panel.totals = { jobs: 1, agentJobs: 0, totalAtomics: '5000', agentAtomics: '0', tokens: 1 };
		return { root, statsEl, panel, rescans };
	}

	it('adds a scan to the top once, counts it, and labels agents as agents', () => {
		const { root, statsEl, panel } = mount();
		const row = { ticket_id: 't1', dancer: '2', payer: THREE_MINT, agent: true, amount_atomics: '5000', scan: report };
		panel.add(row);
		panel.add(row);
		expect(root.querySelectorAll('.club-labor-item')).toHaveLength(1);
		expect(root.textContent).toContain('$THREE');
		expect(root.textContent).toContain('Dancer 2');
		expect(root.querySelector('.club-tip-agent')).not.toBeNull();
		expect(panel.totals).toMatchObject({ jobs: 2, agentJobs: 1, totalAtomics: '10000', agentAtomics: '5000' });
		expect(statsEl.textContent).toContain('1 from agents');
	});

	it('ignores plain tips and offers a rescan of the same mint', () => {
		const { root, panel, rescans } = mount();
		panel.add({ ticket_id: 't2', dancer: '1', amount_atomics: '1000' });
		expect(root.children).toHaveLength(0);
		panel.add({ ticket_id: 't3', dancer: '1', payer: 'x', scan: report });
		root.querySelector('[data-rescan]').click();
		expect(rescans).toEqual([THREE_MINT]);
	});
});
