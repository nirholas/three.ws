// /models/:id: one model, with one main button that says what you can do.
//
// The viewer is given a rougher copy of the model through a link that expires.
// The original only ever arrives through /download, for people allowed it.

import { apiFetch } from './api.js';
import { configureSkillPurchase, openAssetPurchaseFlow, USDC_MAINNET_MINT } from './shared/skill-purchase.js';
import { $, CATEGORIES, get, LICENSES, loginUrl, money, node, priceLabel, read } from './models-lib.js';

const id = location.pathname.split('/')[2];
const say = (text) => {
	$('ml-status').textContent = text;
	$('ml-status').hidden = !text;
};

async function load() {
	let page;
	try {
		page = await get(`/api/model-listings/${encodeURIComponent(id)}`);
	} catch (err) {
		$('ml-item').hidden = true;
		return say(err.status === 404 ? 'This model does not exist, or is not public.' : err.message);
	}
	const { listing: m } = page;
	document.title = `${m.title} · three.ws`;
	say('');
	stage(page);
	$('ml-side').replaceChildren(...side(page));
	$('ml-about').replaceChildren(...about(page));
	$('ml-item').hidden = false;
}

function stage({ listing: m, preview_url: src }) {
	if ($('ml-stage').children.length) return;
	if (!src) return $('ml-stage').append(node('p', { textContent: 'The 3D view appears once the model is published.' }));
	const viewer = document.createElement('model-viewer');
	for (const [k, v] of Object.entries({ src, alt: `3D view of ${m.title}`, 'camera-controls': '', 'touch-action': 'pan-y', 'shadow-intensity': '0.6' })) viewer.setAttribute(k, v);
	if (m.thumb_url) viewer.setAttribute('poster', m.thumb_url);
	viewer.addEventListener('contextmenu', (e) => e.preventDefault());
	$('ml-stage').append(viewer);
}

const button = (label, onClick, main = false) => {
	const b = node('button', { type: 'button', className: `ml-btn${main ? ' ml-btn-main' : ''}`, textContent: label });
	b.addEventListener('click', () => onClick(b));
	return b;
};

function side(page) {
	const { listing: m, owner } = page;
	const by = m.creator.username ? node('a', { href: `/u/${encodeURIComponent(m.creator.username)}`, textContent: m.creator.name }) : m.creator.name;
	const error = node('p', { className: 'ml-error', hidden: true });
	error.setAttribute('role', 'alert');
	return [
		node('h1', { textContent: m.title }),
		node('p', { className: 'ml-note' }, 'By ', by),
		owner && m.status !== 'live' ? node('p', { className: 'ml-notice', textContent: m.status_note || 'Only you can see this. It is not published yet.' }) : null,
		node('p', { className: 'ml-price', textContent: priceLabel(m) }),
		...actions(page, error),
		error,
		node('div', { className: 'ml-actions' }, likeButton(page, error), owner ? node('a', { className: 'ml-btn', href: '/models/mine', textContent: 'Edit' }) : null),
	].filter(Boolean);
}

function actions(page, error) {
	const { listing: m } = page;
	if (page.can_download) {
		return [
			node(
				'div',
				{ className: 'ml-actions' },
				button('Download', (b) => download(b, error), true),
				node('a', { className: 'ml-btn', href: `/print?listing=${m.id}`, textContent: 'Print it' }),
			),
			m.access === 'paid' && !page.owner ? node('p', { className: 'ml-note', textContent: 'You own this model.' }) : null,
		];
	}
	if (m.access === 'view_only') return [node('p', { className: 'ml-note', textContent: 'The maker shares this one to look at only.' })];
	if (!page.for_sale) return [node('p', { className: 'ml-note', textContent: 'Not for sale yet. The maker still has to add a wallet to be paid in.' })];
	const fee = Math.floor(m.price_usd * page.fee_percent) / 100;
	return [
		node('div', { className: 'ml-actions' }, button(`Buy for ${money(m.price_usd)}`, () => buy(m), true)),
		node('p', { className: 'ml-note', textContent: 'You get the full-detail file, to use and print for yourself. You pay in USDC.' }),
		fee > 0 ? node('p', { className: 'ml-note', textContent: `${money(m.price_usd - fee)} goes to the maker and ${money(fee)} to three.ws.` }) : null,
	];
}

async function download(b, error) {
	b.disabled = true;
	error.hidden = true;
	try {
		const { url } = await read(fetch(`/api/model-listings/${id}/download`, { method: 'POST', credentials: 'include' }));
		location.assign(url);
	} catch (err) {
		error.textContent = err.message;
		error.hidden = false;
	} finally {
		b.disabled = false;
	}
}

async function buy(m) {
	const me = await fetch('/api/auth/me', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null), () => null);
	if (!me?.user) return location.assign(loginUrl());
	openAssetPurchaseFlow({
		item_type: 'model',
		item_id: m.id,
		label: m.title,
		price: { amount: String(Math.round(m.price_usd * 100) * 10_000), mint_decimals: 6, currency_mint: USDC_MAINNET_MINT },
	});
}

function likeButton(page, error) {
	const m = page.listing;
	const paint = (b) => {
		b.textContent = `${page.liked ? 'Liked' : 'Like'} · ${m.likes.toLocaleString('en-US')}`;
		b.setAttribute('aria-pressed', String(page.liked));
	};
	const b = button('', async () => {
		b.disabled = true;
		error.hidden = true;
		try {
			const out = await read(
				apiFetch(`/api/model-listings/${id}/like`, {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ liked: !page.liked }),
				}),
			);
			page.liked = out.liked;
			m.likes = out.likes;
			paint(b);
		} catch (err) {
			if (err.status === 401) return location.assign(loginUrl());
			error.textContent = err.message;
			error.hidden = false;
		} finally {
			b.disabled = false;
		}
	});
	paint(b);
	return b;
}

function about({ listing: m }) {
	const size = m.size_mm && `${m.size_mm.map((n) => Math.round(n * 10) / 10).join(' x ')} mm`;
	const facts = [
		['Category', CATEGORIES[m.category]],
		['Size', size],
		['Faces', m.faces?.toLocaleString('en-US')],
		['File', m.file_bytes && `GLB, ${(m.file_bytes / 1048576).toFixed(1)} MB`],
		['Ready to print', m.print_score === null || m.print_score === undefined ? null : `${m.print_score} out of 100`],
		['Use', m.access === 'view_only' ? 'All rights reserved' : LICENSES[m.license]],
	].filter(([, v]) => v);
	return [
		m.description ? node('p', { className: 'ml-desc', textContent: m.description }) : null,
		node('dl', { className: 'ml-facts' }, ...facts.flatMap(([k, v]) => [node('dt', { textContent: k }), node('dd', { textContent: v })])),
		node('p', { className: 'ml-note' }, 'The view above is a lower-detail copy. ', node('a', { href: '/report', textContent: 'Report this model' })),
	].filter(Boolean);
}

configureSkillPurchase({ onPurchased: load });
load();
