// /models: search and browse. Listings come first; the free library and models
// made on three.ws follow as two short rows, so the page is useful from day one.

import { $, card, CATEGORIES, get, listingCard, node } from './models-lib.js';

const PAGE = 24;
let turn = 0;
let next = null;

const filters = () => {
	const url = new URLSearchParams(location.search);
	return { q: url.get('q') || '', category: url.get('category') || '', access: url.get('access') || '', sort: url.get('sort') || 'popular' };
};

function go(change) {
	const merged = { ...filters(), ...change };
	const params = new URLSearchParams(Object.entries(merged).filter(([k, v]) => v && !(k === 'sort' && v === 'popular')));
	history.pushState(null, '', params.size ? `/models?${params}` : '/models');
	load();
}

function chips(counts, active) {
	const total = Object.values(counts).reduce((a, b) => a + b, 0);
	const chip = (key, label, n) => {
		const b = node('button', { type: 'button', className: 'ml-chip' }, label, node('span', { textContent: n.toLocaleString('en-US') }));
		b.setAttribute('aria-pressed', String(active === key));
		b.addEventListener('click', () => go({ category: key }));
		return b;
	};
	const focused = [...$('ml-chips').children].indexOf(document.activeElement);
	const shown = Object.entries(CATEGORIES).filter(([k]) => counts[k] || k === active);
	$('ml-chips').replaceChildren(...(total || active ? [chip('', 'All', total), ...shown.map(([k, label]) => chip(k, label, counts[k] || 0))] : []));
	if (focused >= 0) $('ml-chips').children[Math.min(focused, shown.length)]?.focus();
}

async function load({ more = false } = {}) {
	const mine = ++turn;
	const f = filters();
	$('ml-q').value = f.q;
	$('ml-access').value = f.access;
	$('ml-sort').value = f.sort;
	const status = $('ml-status');
	const moreBtn = $('ml-more');
	moreBtn.disabled = true;
	if (!more) status.textContent = 'Loading models...';
	try {
		const params = new URLSearchParams({ ...f, limit: PAGE, offset: more ? next : 0 });
		const out = await get(`/api/model-listings?${params}`);
		if (mine !== turn) return;
		if (!more) $('ml-grid').replaceChildren();
		$('ml-grid').append(...out.items.map(listingCard));
		next = out.next_offset;
		moreBtn.hidden = next === null;
		chips(out.categories, f.category);
		$('ml-access').hidden = !out.sales_open;
		const empty = !$('ml-grid').children.length;
		status.textContent = !empty ? '' : f.q || f.category || f.access ? 'Nothing matches. Try fewer filters or a simpler word.' : 'Nobody has listed a model yet. Yours can be the first.';
	} catch (err) {
		if (mine === turn) status.textContent = `The models could not load. ${err.message}`;
	} finally {
		if (mine === turn) moreBtn.disabled = false;
	}
	if (!more) rows(f, mine);
}

/** The two rows below. Each hides itself when it has nothing for this search. */
function rows({ q, category, access }, mine) {
	const plain = !category && access !== 'paid';
	const fill = async (id, wanted, fetchCards) => {
		const cards = wanted ? await fetchCards().catch(() => []) : [];
		if (mine !== turn) return;
		$(id).hidden = !cards.length;
		$(id).querySelector('ul').replaceChildren(...cards);
	};
	fill('ml-library', plain, async () => {
		const { items } = await get(`/api/catalog?${new URLSearchParams({ kind: 'object', limit: 12, ...(q ? { q } : {}) })}`);
		return items.map((i) => {
			const printHref = `/print?item=${encodeURIComponent(i.id)}`;
			return card({ href: printHref, title: i.title, thumb: i.thumb, price: 'Free', menu: { printHref } });
		});
	});
	fill('ml-community', plain && !q, async () => {
		const { creations } = await get('/api/forge-gallery?scope=archive&limit=12');
		return creations.map((c) => {
			const href = `/m/${c.id}`;
			return card({ href, title: c.prompt || 'Untitled model', thumb: c.preview_image_url, price: 'Free', menu: { href, creationId: c.id } });
		});
	});
}

$('ml-search').addEventListener('submit', (e) => {
	e.preventDefault();
	go({ q: $('ml-q').value.trim() });
});
$('ml-access').addEventListener('change', (e) => go({ access: e.target.value }));
$('ml-sort').addEventListener('change', (e) => go({ sort: e.target.value }));
$('ml-more').addEventListener('click', () => load({ more: true }));
window.addEventListener('popstate', () => load());
load();
