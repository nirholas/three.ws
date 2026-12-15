// @vitest-environment jsdom
// The footer's two buttons, run through the real public/footer.js injecting the
// real public/footer.html.
//
// The bug: their handlers lived in an inline <script> inside footer.html, but
// footer.js inserts the fragment with innerHTML, and a browser never runs a
// <script> inserted that way. On production "Cookie settings" opened nothing
// and the $THREE address copy button never copied (verified on
// https://three.ws/accessibility, 2026-12-03).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const FOOTER_JS = readFileSync(resolve(process.cwd(), 'public/footer.js'), 'utf8');
const FOOTER_HTML = readFileSync(resolve(process.cwd(), 'public/footer.html'), 'utf8');

async function mountFooter() {
	document.head.innerHTML = '';
	document.body.innerHTML = '<div id="footer-container"></div>';
	// footer.css is "loaded" as soon as its <link> appears, so injection proceeds.
	const observer = new MutationObserver((records) => {
		for (const r of records) {
			for (const node of r.addedNodes) {
				if (node.tagName === 'LINK') node.dispatchEvent(new Event('load'));
			}
		}
	});
	observer.observe(document.head, { childList: true });
	vi.stubGlobal('fetch', vi.fn(async () => new Response(FOOTER_HTML)));
	vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
	new Function(FOOTER_JS)();
	await vi.waitFor(() => {
		if (!document.getElementById('footer-cookie-settings')) throw new Error('footer not injected');
	});
	observer.disconnect();
}

beforeEach(() => {
	delete window.threewsConsent;
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('footer buttons', () => {
	it('ships no inline script in the fragment, since innerHTML never runs one', () => {
		expect(FOOTER_HTML).not.toMatch(/<script[\s>]/i);
	});

	it('says the Global Privacy Control signal was honored when the browser sends it', async () => {
		Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true });
		try {
			await mountFooter();
			const note = document.getElementById('footer-cookie-note');
			expect(note.hidden).toBe(false);
			expect(note.textContent).toBe('Opt-out preference signal honored');
		} finally {
			delete navigator.globalPrivacyControl;
		}
	});

	it('keeps the note hidden without a Global Privacy Control signal', async () => {
		await mountFooter();
		expect(document.getElementById('footer-cookie-note').hidden).toBe(true);
	});

	it('opens the consent dialog when the consent script is already on the page', async () => {
		await mountFooter();
		const open = vi.fn();
		window.threewsConsent = { open };
		document.getElementById('footer-cookie-settings').click();
		expect(open).toHaveBeenCalledTimes(1);
	});

	it('loads the consent script on demand and opens the dialog once it arrives', async () => {
		await mountFooter();
		document.getElementById('footer-cookie-settings').click();
		const script = document.head.querySelector('script[src="/cookie-consent.js"]');
		expect(script?.type).toBe('module');
		const open = vi.fn();
		window.threewsConsent = { open };
		script.dispatchEvent(new Event('load'));
		expect(open).toHaveBeenCalledTimes(1);
	});

	it('says so when a browser extension blocks the consent script', async () => {
		await mountFooter();
		const btn = document.getElementById('footer-cookie-settings');
		btn.click();
		document.head.querySelector('script[src="/cookie-consent.js"]').dispatchEvent(new Event('error'));
		const note = document.getElementById('footer-cookie-note');
		expect(note.hidden).toBe(false);
		expect(note.textContent).toMatch(/blocked/i);
		expect(note.textContent).toMatch(/analytics stay off/i);
		expect(btn.getAttribute('aria-describedby')).toBe('footer-cookie-note');
		// A second click retries rather than stacking script tags.
		btn.click();
		expect(document.head.querySelectorAll('script[src="/cookie-consent.js"]').length).toBe(1);
	});

	it('still reports the block when the page head loader already tried the script and failed', async () => {
		await mountFooter();
		// Every page's <head> appends this tag on load; a blocker has already killed it.
		const headTag = document.createElement('script');
		headTag.type = 'module';
		headTag.src = '/cookie-consent.js';
		document.head.appendChild(headTag);
		document.getElementById('footer-cookie-settings').click();
		const tags = document.head.querySelectorAll('script[src="/cookie-consent.js"]');
		expect(tags.length).toBe(2);
		tags[1].dispatchEvent(new Event('error'));
		expect(document.getElementById('footer-cookie-note').hidden).toBe(false);
	});

	it('copies the $THREE address and confirms it', async () => {
		await mountFooter();
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		const btn = document.getElementById('footer-ca-copy');
		const orig = btn.textContent;
		btn.click();
		expect(writeText).toHaveBeenCalledWith('FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump');
		await vi.waitFor(() => expect(btn.textContent).toBe('Copied!'));
		await vi.waitFor(() => expect(btn.textContent).toBe(orig), { timeout: 2500 });
	});

	it('tells the visitor to select the address when the clipboard refuses', async () => {
		await mountFooter();
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText: vi.fn(async () => { throw new Error('denied'); }) },
			configurable: true,
		});
		const btn = document.getElementById('footer-ca-copy');
		btn.click();
		await vi.waitFor(() => expect(btn.textContent).toBe('Copy failed, select it instead'));
	});
});
