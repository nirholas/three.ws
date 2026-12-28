// Shared by the three model library pages: /models, /models/:id, /models/mine.

import { modelMenuButton } from './model-menu.js';

export const CATEGORIES = {
	art: 'Art', figures: 'Figures', home: 'Home', tools: 'Tools', toys: 'Toys and games', gadgets: 'Gadgets',
	fashion: 'Fashion', vehicles: 'Vehicles', nature: 'Nature', architecture: 'Buildings', other: 'Other',
};
export const LICENSES = {
	cc0: 'Free for any use, no credit needed (CC0)',
	'cc-by': 'Free for any use, credit the maker (CC BY)',
	personal: 'For your own use only',
};

export const $ = (id) => document.getElementById(id);
export const money = (usd) => `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const priceLabel = (m) => ({ free: 'Free', paid: m.price_usd === null ? 'For sale' : money(m.price_usd), view_only: 'View only' })[m.access];

export function node(tag, props = {}, ...children) {
	const el = Object.assign(document.createElement(tag), props);
	el.append(...children.filter((c) => c !== null && c !== undefined));
	return el;
}

/** Read a reply, or throw an error a person can act on. */
export async function read(promise) {
	const res = await promise.catch(() => null);
	if (!res) throw new Error('No connection. Check your internet and try again.');
	const body = await res.json().catch(() => null);
	if (res.ok) return body;
	const err = new Error(body?.error_description || body?.message || 'Something went wrong. Try again.');
	err.status = res.status;
	throw err;
}
export const get = (path) => read(fetch(path, { credentials: 'include' }));
export const loginUrl = () => `/login?next=${encodeURIComponent(location.pathname + location.search)}`;

/** One card in a grid. The price sits where the eye goes after the name. `menu` fills its "..." button. */
export function card({ href, title, thumb, price = '', by = '', menu }) {
	const img = node('img', { src: thumb || '', alt: '', loading: 'lazy', width: 240, height: 240 });
	img.addEventListener('error', () => (img.style.visibility = 'hidden'), { once: true });
	return node(
		'li',
		{},
		node(
			'a',
			{ className: 'ml-tile', href },
			img,
			node('span', { className: 'ml-tile-title', textContent: title }),
			by || price
				? node('span', { className: 'ml-tile-meta' }, node('span', { textContent: by }), price ? node('strong', { textContent: price }) : null)
				: null,
		),
		menu ? modelMenuButton({ name: title, className: 'ml-more-btn' }, menu) : null,
	);
}
export const listingCard = (m) => {
	const href = `/models/${m.id}`;
	const menu = { href, printHref: m.access === 'free' ? `/print?listing=${m.id}` : undefined };
	return card({ href, title: m.title, thumb: m.thumb_url, price: priceLabel(m), by: m.creator.name, menu });
};
