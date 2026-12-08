// @vitest-environment jsdom
//
// public/glossary.js wraps the first occurrence of each glossary term on a page
// in <span class="tws-tt" data-term="..."> so a tooltip can attach. It runs on
// DOMContentLoaded, usually before the catalog fetch lands. On 2026-12-08,
// /forge?lang=ar and ?lang=de at phone width kept the footer note under the
// forge ("Multi-engine pipeline. ...") in English although both catalogs
// translate it: the glossary had wrapped "MCP" inside that data-i18n-html
// paragraph, the runtime read the changed innerHTML as a value the page wrote,
// and stood back for good. Whether the note translated came down to which of
// the two ran first.
//
// A glossary wrapper is decoration, not a page rewrite. These tests run the
// real glossary script against the real runtime.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { applyCatalog, primeOwnership } from '../src/i18n.js';

const catalog = (map) => (key) => (key in map ? map[key] : key);

const EN = 'Agents can use the same pipeline over MCP at <a href="/docs">/api/mcp-3d</a>.';
const AR = 'يمكن للوكلاء استخدام نفس خط الأنابيب عبر MCP على <a href="/docs">/api/mcp-3d</a>.';

async function glossaryWraps() {
	vi.resetModules();
	delete window.__twsGlossary;
	await import('../public/glossary.js');
	const span = document.querySelector('#note .tws-tt');
	expect(span?.dataset.term).toBe('mcp');
}

describe('a glossary tooltip never stops a block from translating', () => {
	beforeEach(() => {
		document.body.innerHTML = `<main><p id="note" data-i18n-html="p.note">${EN}</p></main>`;
		primeOwnership(document);
	});

	it('translates a data-i18n-html block whose term the glossary wrapped first', async () => {
		await glossaryWraps();
		applyCatalog(document, catalog({ 'p.note': AR }));
		expect(document.getElementById('note').innerHTML).toBe(AR);
	});

	it('keeps the tooltip on the English pass, where the copy does not change', async () => {
		await glossaryWraps();
		applyCatalog(document, catalog({ 'p.note': EN }));
		expect(document.querySelector('#note .tws-tt')?.textContent).toBe('MCP');
	});

	it('still leaves alone a block the page really rewrote', async () => {
		await glossaryWraps();
		document.getElementById('note').innerHTML = 'Live status: <b>3 engines up</b>';
		applyCatalog(document, catalog({ 'p.note': AR }));
		expect(document.getElementById('note').innerHTML).toBe('Live status: <b>3 engines up</b>');
	});
});
