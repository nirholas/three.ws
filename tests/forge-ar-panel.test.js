// @vitest-environment jsdom
//
// The Forge result panel's "See it in your space" hand-off. It used to point
// the QR code and links at /forge/embed (no Quick Look file, no Android
// tap-to-launch) and read the GLB straight off the Download link, which a
// local edit repoints at a blob: URL no phone can open. Every route now goes
// through /ar/view with a public GLB picked by resolveArSource.

import { describe, it, expect, beforeEach } from 'vitest';
import { showARPanel } from '../src/forge-ar.js';

const GLB = 'https://three.ws/cdn/forge/nvidia/768d11c3-62d7-4c15-bb16-630e22706913.glb';
const WEB = GLB.replace(/\.glb$/, '.web.glb');

function hrefs(root) {
	return [...root.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
}

describe('Forge "See it in your space" panel', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
		window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
		// jsdom has <dialog> but not its modal API; the shared Modal opens one.
		HTMLDialogElement.prototype.showModal ??= function showModal() { this.setAttribute('open', ''); };
		HTMLDialogElement.prototype.close ??= function close() { this.removeAttribute('open'); };
	});

	it('links the desktop CTA to /ar/view with the full GLB, never /forge/embed or the meshopt copy', () => {
		const modal = showARPanel({ glbUrl: WEB, title: 'Desk fan' });
		const links = hrefs(modal.bodyEl);
		const cta = links.find((h) => h.includes('/ar/view'));
		expect(cta).toBeTruthy();
		const u = new URL(cta);
		expect(u.origin).toBe('https://three.ws');
		expect(u.searchParams.get('src')).toBe(GLB);
		expect(u.searchParams.get('title')).toBe('Desk fan');
		expect(links.some((h) => h.includes('/forge/embed'))).toBe(false);
		expect(modal.bodyEl.querySelector('.tws-ar-qr svg')).toBeTruthy();
	});

	it('skips a blob: Download link and uses the viewer source, warning that local edits are not included', () => {
		const modal = showARPanel({ candidates: ['blob:https://three.ws/1234', GLB], title: 'Desk fan' });
		const cta = hrefs(modal.bodyEl).find((h) => h.includes('/ar/view'));
		expect(new URL(cta).searchParams.get('src')).toBe(GLB);
		expect(hrefs(modal.bodyEl).some((h) => h.startsWith('blob:'))).toBe(false);
		expect(modal.bodyEl.textContent).toMatch(/Edits you made in this tab are not included/);
	});

	it('explains how to save when the only copy is in this tab, instead of a QR code that opens nothing', () => {
		const modal = showARPanel({ candidates: ['blob:https://three.ws/1234'], title: 'Desk fan' });
		expect(modal.bodyEl.querySelector('.tws-ar-qr')).toBeNull();
		expect(modal.bodyEl.textContent).toMatch(/Save this version to view it in AR/);
	});
});
