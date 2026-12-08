// "Get it printed": live prices from Craftcloud's (All3DP) ~186-shop print
// network for a Forge model, with no three.ws checkout in the way.
//
// This is deliberately not Materialize. Materialize is our own print pipeline
// (we take payment in USDC, screen, submit to a fulfillment adapter, ship a
// certificate). This panel uploads the model straight to Craftcloud, shows
// what every shop that can run the job would charge, and the buyer pays
// Craftcloud directly on Craftcloud's own site. three.ws never touches the
// money, which is also why there is no "continue to checkout" button here:
// Craftcloud's public API has no endpoint that hands a server-created cart
// back to a browser for payment (api/_lib/print/adapters/craftcloud.js), so
// the honest next step is the STL this panel already generated plus a link to
// Craftcloud's own upload page, where pasting the file reproduces the same
// prices in the buyer's own, checkout-capable session.

import { slicerModelUrl } from './slicer-handoff.js';
import { formatLength } from './print-units.js';
import { mountPrintSizeField, printSizeFieldHtml } from './print-size-field.js';
import { countryName, shipCountries } from './print-regions.js';

const log = (...args) => {
	if (typeof console !== 'undefined') console.debug('[craftcloud-print]', ...args);
};

function esc(s) {
	return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

function money(n, currency) {
	if (!Number.isFinite(n)) return 'n/a';
	try {
		return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(n);
	} catch {
		return `${currency || '$'}${n.toFixed(2)}`;
	}
}

function injectStyles() {
	if (document.getElementById('ccp-styles')) return;
	const style = document.createElement('style');
	style.id = 'ccp-styles';
	style.textContent = `
		.ccp { display: flex; flex-direction: column; gap: var(--space-sm, 0.6rem); }
		.ccp-intro { margin: 0; font-size: var(--text-xs, 0.78rem); color: var(--ink-dim, #999); line-height: 1.5; }
		.ccp-btn {
			align-self: flex-start; display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer;
			background: var(--accent, #7c6cff); color: var(--bg-0, #0a0a0a); border: 1px solid var(--accent, #7c6cff);
			border-radius: var(--radius-md, 8px); padding: 0.5rem 0.9rem; font: inherit; font-size: var(--text-sm, 0.85rem); font-weight: 600;
			transition: opacity 0.15s ease, transform 0.15s ease;
		}
		.ccp-btn:hover { opacity: 0.9; }
		.ccp-btn:active { transform: translateY(1px); }
		.ccp-btn:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
		.ccp-btn:disabled { opacity: 0.6; cursor: not-allowed; }
		.ccp-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-sm, 0.6rem); }
		.ccp .sh-note { margin: 0; font-size: var(--text-xs, 0.78rem); color: var(--ink-dim, #999); }
		.ccp-select {
			background: var(--surface-1, #16161d); border: 1px solid var(--stroke, rgba(255,255,255,0.12)); border-radius: var(--radius-md, 8px);
			color: var(--ink, #eee); font: inherit; font-size: var(--text-sm, 0.85rem); padding: 0.45rem 0.6rem; max-width: 14rem; cursor: pointer;
			transition: border-color 0.15s ease;
		}
		.ccp-select:hover { border-color: var(--stroke-strong, rgba(255,255,255,0.24)); }
		.ccp-select:active { background: var(--surface-2, rgba(255,255,255,0.06)); }
		.ccp-select:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
		.ccp-estimate {
			display: inline-block; padding: 0.05rem 0.4rem; margin-right: 0.3rem; border-radius: 999px; font-size: 0.7rem; font-weight: 700;
			text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink, #eee); border: 1px solid var(--stroke-strong, rgba(255,255,255,0.24));
		}
		.ccp-caption { caption-side: bottom; text-align: left; padding: 0.4rem 0.5rem; font-size: var(--text-xs, 0.72rem); color: var(--ink-dim, #999); }
		.ccp-error + .ccp-row { margin-top: 0.1rem; }
		.ccp-status { margin: 0; font-size: var(--text-xs, 0.78rem); color: var(--ink-dim, #999); display: flex; align-items: center; gap: 0.4rem; }
		.ccp-spinner {
			display: inline-block; width: 0.85em; height: 0.85em; border: 2px solid currentColor;
			border-right-color: transparent; border-radius: 50%; animation: ccp-spin 0.7s linear infinite; flex: none;
		}
		@keyframes ccp-spin { to { transform: rotate(360deg); } }
		.ccp-error { margin: 0; padding: 0.6rem 0.75rem; border-radius: var(--radius-md, 8px); border: 1px solid var(--danger, #ff6b6b); color: var(--danger, #ff6b6b); font-size: var(--text-xs, 0.78rem); }
		.ccp-summary { margin: 0; font-size: var(--text-xs, 0.78rem); color: var(--ink-dim, #999); }
		.ccp-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm, 0.85rem); }
		.ccp-table th { text-align: left; font-size: var(--text-xs, 0.72rem); text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink-dim, #999); padding: 0.3rem 0.5rem; border-bottom: 1px solid var(--stroke, rgba(255,255,255,0.12)); }
		.ccp-table td { padding: 0.45rem 0.5rem; border-bottom: 1px solid var(--stroke, rgba(255,255,255,0.08)); vertical-align: top; }
		.ccp-table tr.is-cheapest td { background: var(--surface-2, rgba(124,108,255,0.08)); }
		.ccp-table .ccp-price { font-weight: 700; white-space: nowrap; }
		.ccp-table .ccp-ship { color: var(--ink-dim, #999); font-size: var(--text-xs, 0.78rem); }
		.ccp-colors { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem; margin-top: 0.2rem; font-size: var(--text-xs, 0.72rem); color: var(--ink-dim, #999); }
		.ccp-swatch { width: 0.7rem; height: 0.7rem; border-radius: 50%; border: 1px solid var(--stroke-strong, rgba(255,255,255,0.24)); flex: none; }
		.ccp-wrap { max-height: 320px; overflow: auto; border: 1px solid var(--stroke, rgba(255,255,255,0.12)); border-radius: var(--radius-md, 8px); }
		.ccp-next { margin: 0; padding: 0.7rem 0.85rem; border-radius: var(--radius-md, 8px); border: 1px solid var(--stroke, rgba(255,255,255,0.12)); background: var(--surface-1, #16161d); font-size: var(--text-xs, 0.78rem); line-height: 1.55; color: var(--ink, #eee); }
		.ccp-next a { color: var(--accent, #7c6cff); }
		.ccp-next a:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
		@media (prefers-reduced-motion: reduce) { .ccp-spinner { animation-duration: 1.5s; } }
	`;
	document.head.appendChild(style);
}

const COUNTRY_KEY = 'three.ws:print-country';
const CLIENT_TIMEOUT_MS = 150_000;

function initialCountry() {
	try {
		const saved = localStorage.getItem(COUNTRY_KEY);
		if (saved && countryName(saved)) return saved;
	} catch {
		/* storage blocked: use the browser's region */
	}
	const region = /-([A-Z]{2})\b/.exec(typeof navigator !== 'undefined' ? navigator.language || '' : '')?.[1];
	return region && countryName(region) ? region : 'US';
}

/**
 * What to tell the buyer when a quote did not come back. The server writes a
 * designed sentence for each failure (size, region, timeout, outage, rate
 * limit); a failure that never reached it gets one here.
 */
export function craftcloudErrorMessage(body, status) {
	const said = body?.error_description || body?.error?.message || body?.message;
	if (said && typeof said === 'string') return said;
	if (status === 429) return 'Too many price checks from this connection just now. Wait a minute, then try again.';
	if (status === 504) return 'Craftcloud took too long to answer. Try again in a minute.';
	return `Craftcloud prices could not be fetched (HTTP ${status}). Try again in a few minutes.`;
}

/**
 * Render the "Get it printed" panel into `host`: a size, a country to ship
 * to, a button that fetches live Craftcloud prices, then the results with the
 * cheapest option on top, every price labelled an estimate in its currency,
 * and the way to finish the purchase on Craftcloud's own site.
 *
 * @param {HTMLElement} host
 * @param {{ creationId?: string|null, glbUrl?: string|null }} opts
 */
export function renderCraftcloudPrint(host, { creationId = null, glbUrl = null } = {}) {
	injectStyles();
	if (!creationId && !glbUrl) {
		host.innerHTML = '<p class="ccp-intro">Save this model first; Craftcloud needs a stored file to upload.</p>';
		return;
	}
	const uid = `ccp-${Math.random().toString(36).slice(2, 9)}`;
	const sizeField = printSizeFieldHtml(uid);
	const country = initialCountry();
	host.innerHTML = `
		<div class="ccp">
			<p class="ccp-intro">Craftcloud compares about 186 print shops worldwide. Upload this model to see their prices by material and shop, then finish the order on Craftcloud. three.ws never takes payment for this.</p>
			<div class="ccp-row">
				${sizeField.labelHtml}
				${sizeField.fieldHtml}
				<label class="sh-note" for="${uid}-country">Ship to</label>
				<select class="ccp-select" id="${uid}-country">
					${shipCountries()
						.map((c) => `<option value="${c.code}"${c.code === country ? ' selected' : ''}>${esc(c.name)}</option>`)
						.join('')}
				</select>
			</div>
			${sizeField.noteHtml}
			<button class="ccp-btn" type="button" data-role="go">Get live Craftcloud prices</button>
			<div class="ccp-result" aria-live="polite"></div>
		</div>`;
	const btn = host.querySelector('[data-role="go"]');
	const countrySel = host.querySelector(`#${uid}-country`);
	const result = host.querySelector('.ccp-result');
	let size = { sizeMm: null, ok: true };
	let running = false;

	const syncButton = () => {
		btn.disabled = running || !size.ok;
	};
	const field = mountPrintSizeField(host, {
		id: uid,
		autoNote: 'Empty keeps real-world units when the model has them and otherwise makes the longest side 100 mm.',
		onChange: (next) => {
			size = next;
			syncButton();
		},
	});
	countrySel.addEventListener('change', () => {
		try {
			localStorage.setItem(COUNTRY_KEY, countrySel.value);
		} catch {
			/* storage blocked: the choice lasts for this page only */
		}
	});

	// The same print-ready STL the quote used, from the slicer endpoint, for a
	// buyer who wants to upload it on Craftcloud themselves or use a local shop.
	const stlLink = (label, sizeMm) => {
		if (!creationId) return '';
		try {
			return `<a href="${esc(slicerModelUrl(location.origin, creationId, { sizeMm }))}" download>${esc(label)}</a>`;
		} catch {
			return ''; // not a UUID: there is no stored STL to link
		}
	};

	const showError = (message) => {
		const download = stlLink('download the STL', size.sizeMm);
		result.innerHTML = `
			<p class="ccp-error" role="alert">${esc(message)}</p>
			<div class="ccp-row">
				<button class="ccp-btn" type="button" data-role="retry">Try again</button>
			</div>
			<p class="ccp-next">Prices can also be had without this panel: ${download ? `${download} and ` : ''}upload it on <a href="https://craftcloud3d.com/upload" target="_blank" rel="noopener">Craftcloud's own page</a>${download ? ', or take it to any local print shop' : ''}.</p>`;
		result.querySelector('[data-role="retry"]').addEventListener('click', run);
	};

	async function run() {
		const current = field.state();
		size = current;
		if (!current.ok) {
			syncButton();
			field.focus();
			return;
		}
		running = true;
		syncButton();
		result.innerHTML = '<p class="ccp-status"><span class="ccp-spinner" aria-hidden="true"></span> Uploading to Craftcloud and pricing across its network. This checks dozens of shops, so it can take up to a minute.</p>';
		const payload = { ...(creationId ? { creationId } : { glbUrl }), country: countrySel.value };
		if (current.sizeMm) payload.sizeMm = current.sizeMm;
		try {
			const res = await fetch('/api/print/craftcloud-quote', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(payload),
				signal: AbortSignal.timeout(CLIENT_TIMEOUT_MS),
			});
			const body = await res.json().catch(() => null);
			if (!res.ok || !body) {
				showError(craftcloudErrorMessage(body, res.status));
				return;
			}
			renderResult(body, current.unit);
		} catch (err) {
			log('quote failed', err);
			showError(
				err?.name === 'TimeoutError'
					? 'Craftcloud did not finish pricing within two and a half minutes. Try again, or use the STL below.'
					: 'Could not reach three.ws to ask Craftcloud. Check your connection and try again.',
			);
		} finally {
			running = false;
			syncButton();
		}
	}

	// One row is one material finish at one shop; its colors are listed under
	// the name, priced at the cheapest of them.
	function colorsHtml(q) {
		const colors = Array.isArray(q.colors) ? q.colors.filter((c) => c && c.name) : [];
		if (colors.length === 0) return '';
		const count = Number.isInteger(q.colorCount) && q.colorCount > colors.length ? q.colorCount : colors.length;
		const swatches = colors
			.slice(0, 8)
			.map((c) => `<span class="ccp-swatch" style="background:${/^#[0-9a-f]{3,8}$/i.test(c.code || '') ? c.code : 'transparent'}" title="${esc(c.name)}"></span>`)
			.join('');
		const label = count === 1 ? esc(colors[0].name) : `${count} colors, from ${esc(colors[0].name)}`;
		return `<span class="ccp-colors">${swatches}<span>${label}</span></span>`;
	}

	function renderResult(data, unit) {
		const where = esc(data.countryName || data.countryCode);
		const sizeText = Number.isFinite(data.sizeMm)
			? `${formatLength(data.sizeMm, unit)}${unit === 'mm' ? '' : ` (${formatLength(data.sizeMm, 'mm')})`} on the longest side${data.sizeMode === 'requested' ? '' : ', sized automatically'}`
			: '';
		const rows = Array.isArray(data.quotes) ? data.quotes : [];
		if (rows.length === 0) {
			result.innerHTML = `<p class="ccp-summary">Craftcloud priced this model but no shop in its network can make it ${sizeText ? `at ${sizeText}` : 'as it is'}. Try another size, or ${stlLink('download the STL', data.sizeMm) || 'download the STL'} for a local shop.</p>`;
			return;
		}
		if (data.shipsToRegion === false) {
			result.innerHTML = `<p class="ccp-summary">Shops can make this model, but none in Craftcloud's network ships to ${where}. Pick another country, or ${stlLink('download the STL', data.sizeMm) || 'download the STL'} for a local print shop.</p>`;
			return;
		}
		// Delivered price, with a shop that cannot ship here ranked last rather
		// than first (its price has no shipping in it, so it only looks cheap).
		const total = (q) => (q.shipping ? q.price + (q.shipping.price || 0) : Infinity);
		const sorted = [...rows].sort((a, b) => total(a) - total(b) || a.price - b.price);
		const tableRows = sorted
			.slice(0, 25)
			.map(
				(q, i) => `
			<tr class="${i === 0 ? 'is-cheapest' : ''}">
				<td>${esc(q.vendorId)}</td>
				<td>${esc(q.materialLabel)}${colorsHtml(q)}</td>
				<td class="ccp-price">${money(q.price, q.currency || data.currency)}</td>
				<td class="ccp-ship">${q.shipping ? `+ ${money(q.shipping.price, q.shipping.currency || data.currency)} shipping, ${esc(q.shipping.deliveryTime || '?')} days` : `does not ship to ${where}`}</td>
			</tr>`,
			)
			.join('');
		const fileRef = stlLink(data.stlFileName || 'model.stl', data.sizeMm) || esc(data.stlFileName || 'the STL');
		result.innerHTML = `
			<p class="ccp-summary"><span class="ccp-estimate">Estimate</span> ${data.vendorCount} shop${data.vendorCount === 1 ? '' : 's'} quoted ${data.quoteCount} material${data.quoteCount === 1 ? '' : 's'}${data.allComplete ? '' : ' so far'}, in ${esc(data.currency)}, shipping to ${where}${sizeText ? `, at ${sizeText}` : ''}.</p>
			<div class="ccp-wrap">
				<table class="ccp-table">
					<caption class="ccp-caption">Estimated prices in ${esc(data.currency)}. Craftcloud sets the final price, VAT and shipping at its checkout.</caption>
					<thead><tr><th scope="col">Shop</th><th scope="col">Material</th><th scope="col">Est. price</th><th scope="col">Shipping</th></tr></thead>
					<tbody>${tableRows}</tbody>
				</table>
			</div>
			<p class="ccp-next">
				three.ws does not take payment for this: Craftcloud has no checkout link it can hand back to another site, so
				<a href="${esc(data.uploadPageUrl)}" target="_blank" rel="noopener">open Craftcloud's upload page</a>
				and drop in ${fileRef}
				to see these prices in your own account and pay there directly.
				${data.voucherApplied ? ' Our referral voucher applies automatically once you sign in.' : ''}
			</p>`;
	}

	btn.addEventListener('click', run);
}

function injectModalStyles() {
	if (document.getElementById('ccp-modal-styles')) return;
	const style = document.createElement('style');
	style.id = 'ccp-modal-styles';
	style.textContent = `
		.ccp-overlay {
			position: fixed; inset: 0; background: rgba(0,0,0,0.6); z-index: 1000;
			display: flex; align-items: center; justify-content: center; padding: 1rem;
		}
		.ccp-modal {
			background: var(--surface-0, #0e0e14); border: 1px solid var(--stroke, rgba(255,255,255,0.14));
			border-radius: var(--radius-lg, 12px); padding: 1.1rem; max-width: 560px; width: 100%;
			max-height: 85vh; overflow: auto; position: relative;
		}
		.ccp-modal h2 { margin: 0 0 0.6rem; font-size: var(--text-md, 1rem); }
		.ccp-modal-close {
			position: absolute; top: 0.7rem; right: 0.7rem; background: none; border: none; color: var(--ink-dim, #999);
			font-size: 1.1rem; line-height: 1; cursor: pointer; padding: 0.3rem;
		}
		.ccp-modal-close:hover, .ccp-modal-close:focus-visible { color: var(--ink, #eee); }
		.ccp-modal-close:focus-visible { outline: 2px solid var(--accent, #7c6cff); outline-offset: 2px; }
	`;
	document.head.appendChild(style);
}

function openCraftcloudModal({ creationId, glbUrl }) {
	injectModalStyles();
	const overlay = document.createElement('div');
	overlay.className = 'ccp-overlay';
	overlay.innerHTML = `
		<div class="ccp-modal" role="dialog" aria-modal="true" aria-label="Get it printed">
			<button class="ccp-modal-close" type="button" aria-label="Close">✕</button>
			<h2>Get it printed</h2>
			<div class="ccp-modal-body"></div>
		</div>`;
	document.body.appendChild(overlay);
	renderCraftcloudPrint(overlay.querySelector('.ccp-modal-body'), { creationId, glbUrl });

	const close = () => {
		overlay.remove();
		document.removeEventListener('keydown', onKey);
	};
	const onKey = (e) => {
		if (e.key === 'Escape') close();
	};
	overlay.querySelector('.ccp-modal-close').addEventListener('click', close);
	overlay.addEventListener('click', (e) => {
		if (e.target === overlay) close();
	});
	document.addEventListener('keydown', onKey);
	overlay.querySelector('.ccp-modal-close').focus();
}

/**
 * Add a "Get it printed" row to a Forge export dropdown (the same `.export-menu`
 * the format and slicer rows live in). Mirrors `mountSlicerMenuItems`'s shape:
 * hidden until a creation id or GLB URL is known, then opens the live-price
 * modal on click.
 *
 * @param {HTMLElement} menu
 */
export function mountCraftcloudMenuItem(menu) {
	let source = { creationId: null, glbUrl: null };
	const item = document.createElement('button');
	item.type = 'button';
	item.className = 'export-item';
	item.setAttribute('role', 'menuitem');
	item.dataset.craftcloud = 'print';
	item.hidden = true;
	item.innerHTML = `
		<span class="fmt">🖨</span>
		<span class="blurb">Get it printed: live Craftcloud prices across ~186 shops, buy direct.</span>
		<span class="status" aria-live="polite"></span>`;
	item.addEventListener('click', () => {
		if (!source.creationId && !source.glbUrl) return;
		openCraftcloudModal(source);
	});
	menu.appendChild(item);
	return {
		setCreation(creationId, glbUrl = null) {
			source = { creationId: creationId || null, glbUrl: glbUrl || null };
			item.hidden = !source.creationId && !source.glbUrl;
		},
	};
}
