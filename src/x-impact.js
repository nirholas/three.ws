// /oracle/x-impact: every @trythreews post and reply pinned on the $THREE
// price and volume chart, each coloured by how much trading followed it
// against the usual for the same hours, with the ranked table and the trait
// and hour-of-day comparisons beside it.
//
// Data: /data/trythreews-volume-impact.json, written by
// `npm run x:archive:volume` (scripts/x-volume-impact.mjs). The measurement is
// api/_lib/x-content/volume-impact.js; the post merge and the verdicts are
// api/_lib/x-content/volume-study.js.

import { createChart, createSeriesMarkers, CrosshairMode, HistogramSeries, LineSeries, PriceScaleMode } from 'lightweight-charts';

const DATA_URL = '/data/trythreews-volume-impact.json';
const PAGE = 50;
const VERDICTS = ['moved', 'rode', 'flat', 'quiet'];
const VERDICT_LABEL = { moved: 'Moved', rode: 'Rode', flat: 'Flat', quiet: 'Quiet' };
const HORIZON_LABEL = { h1: '1 hour', h4: '4 hours', h24: '24 hours' };

const $ = (id) => document.getElementById(id);
const state = { data: null, group: 'post', horizon: 'h4', range: 'all', verdict: 'all', sort: 'excess', shown: PAGE, selected: null };
let chart = null;
let priceSeries = null;
let volumeSeries = null;
let markersPlugin = null;
let momentsById = new Map();
let closeAt = new Map();

// ── formatting ──────────────────────────────────────────────────────────────

const pctOf = (lift) => (lift === null || lift === undefined ? null : (2 ** lift - 1) * 100);
const fmtPct = (lift) => {
	const p = pctOf(lift);
	if (p === null) return 'n/a';
	const r = Math.abs(p) >= 100 ? Math.round(p / 10) * 10 : Math.round(p);
	return `${r >= 0 ? '+' : ''}${r.toLocaleString('en-US')}%`;
};
const fmtMultiple = (lift) => (lift === null || lift === undefined ? 'n/a' : `${(2 ** lift).toFixed(2 ** lift >= 10 ? 0 : 1)}x`);
const fmtUsd = (v) => {
	if (v === null || v === undefined) return 'n/a';
	const a = Math.abs(v);
	const s = a >= 1e6 ? `$${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e3 ? `$${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k` : `$${Math.round(a)}`;
	return v < 0 ? `-${s}` : s;
};
const fmtCount = (v) => (v === null || v === undefined ? 'n/a' : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : v.toLocaleString('en-US'));
const fmtWhen = (iso) => iso.slice(0, 16).replace('T', ' ');
const fmtBeat = (p) => (p === null || p === undefined ? 'n/a' : `${Math.round(p * 100)}%`);

function el(tag, attrs = {}, ...children) {
	const node = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === null || v === undefined || v === false) continue;
		if (k === 'class') node.className = v;
		else if (k === 'text') node.textContent = v;
		else if (k === 'style') node.setAttribute('style', v);
		else node.setAttribute(k, v === true ? '' : String(v));
	}
	for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
	return node;
}

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const postUrl = (id) => `https://x.com/${state.data.handle}/status/${id}`;

// ── data ────────────────────────────────────────────────────────────────────

async function load() {
	$('error').hidden = true;
	$('content').hidden = false;
	let res;
	try {
		res = await fetch(DATA_URL, { cache: 'no-cache' });
	} catch {
		return showError('The request did not reach three.ws. Check your connection and try again.');
	}
	if (!res.ok) return showError(`three.ws answered ${res.status} for the study data. Try again in a minute.`);
	let data;
	try {
		data = await res.json();
	} catch {
		return showError('The study data came back unreadable. Try again in a minute.');
	}
	if (!data?.bars?.rows?.length || !Array.isArray(data.moments)) return showError('The study data is missing its chart series. Try again in a minute.');
	state.data = data;
	data.moments.forEach((m, i) => {
		m.uid = `m${i}`;
		m.barTime = Math.floor(Date.parse(m.at) / 1000 / data.bars.bucketSeconds) * data.bars.bucketSeconds;
	});
	momentsById = new Map(data.moments.map((m) => [m.uid, m]));
	closeAt = new Map(data.bars.rows.map(([t, close]) => [t, close]));
	renderPills();
	renderTiles();
	renderChart();
	renderTable();
	renderFeatures();
	renderHours();
	renderMethodSource();
}

function showError(message) {
	$('content').hidden = true;
	$('error').hidden = false;
	$('error-msg').textContent = message;
}

// ── header ──────────────────────────────────────────────────────────────────

function renderPills() {
	const d = state.data;
	const c = d.counts;
	const through = d.bars.rows.at(-1)[0];
	$('pills').replaceChildren(
		el('span', { class: 'pill' }, el('b', { text: c.sends.toLocaleString('en-US') }), ' sends: ', el('b', { text: c.posts }), ' posts, ', el('b', { text: c.replies.toLocaleString('en-US') }), ' replies'),
		el('span', { class: 'pill' }, el('b', { text: c.measured }), ' post moments and ', el('b', { text: c.replyMeasured }), ' reply moments measured'),
		el('span', { class: 'pill' }, 'Volume through ', el('b', { text: new Date(through * 1000).toISOString().slice(0, 10) })),
	);
}

function renderTiles() {
	const d = state.data;
	const p = d.horizons.posts.h4;
	const r = d.horizons.replies.h4;
	const v = d.verdicts.posts.h4;
	const measured = VERDICTS.reduce((a, k) => a + v[k], 0);
	const reach = d.reach.posts.impressions_h4;
	const clearly = (cmp) => cmp?.ci95 && (cmp.ci95[0] > 0 || cmp.ci95[1] < 0);
	const tile = (k, value, ...desc) => el('div', { class: 'panel tile' }, el('div', { class: 'k', text: k }), el('div', { class: 'v', text: value }), el('div', { class: 'd' }, ...desc));
	$('tiles').replaceChildren(
		tile('After a post', fmtPct(p.posts.medianLift), '4h volume vs usual. Same hours with no post: ', el('b', { text: fmtPct(p.placebo.medianLift) }), clearly(p.postVsPlacebo) ? '. A clear difference.' : '. Not clearly different.'),
		tile('After a reply', fmtPct(r.posts.medianLift), 'Replies with no post nearby. Same hours with nothing sent: ', el('b', { text: fmtPct(r.placebo.medianLift) }), clearly(r.postVsPlacebo) ? '. A clear difference.' : '. Within noise.'),
		tile('Posts that moved it', `${v.moved} of ${measured}`, 'Out-traded 90% of ordinary hours with volume not already rising. ', el('b', { text: v.rode }), ' more rode a rise already under way.'),
		tile('Views vs volume', reach.rho === null ? 'n/a' : reach.rho.toFixed(2), 'Rank correlation between a post’s views and its 4h lift (1 is perfect). ', reach.rho !== null && Math.abs(reach.rho) < 0.3 ? 'Reach alone barely predicts it.' : ''),
	);
}

// ── chart ───────────────────────────────────────────────────────────────────

function themeColors() {
	return {
		text: cssVar('--muted'),
		grid: cssVar('--line-2'),
		line: cssVar('--line'),
		price: cssVar('--price'),
		vol: cssVar('--vol'),
		moved: cssVar('--v-moved'),
		rode: cssVar('--v-rode'),
		flat: cssVar('--v-flat'),
		quiet: cssVar('--v-quiet'),
	};
}

function chartOptions(c) {
	return {
		autoSize: true,
		layout: { background: { color: 'transparent' }, textColor: c.text, fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif', attributionLogo: false, panes: { separatorColor: c.line, separatorHoverColor: c.line } },
		grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
		rightPriceScale: { borderColor: c.line },
		// Hourly bars since launch outnumber the pixels; the default 0.5px floor
		// would stop "All" from ever showing the whole history.
		timeScale: { borderColor: c.line, timeVisible: true, secondsVisible: false, minBarSpacing: 0.02 },
		crosshair: { mode: CrosshairMode.Normal },
	};
}

function pricePrecision(rows) {
	const closes = rows.map((r) => r[1]).filter((v) => v > 0).sort((a, b) => a - b);
	const mid = closes[closes.length >> 1] || 1;
	return Math.min(10, Math.max(2, Math.ceil(-Math.log10(mid)) + 3));
}

function renderChart() {
	const host = $('chart');
	host.replaceChildren();
	const c = themeColors();
	chart = createChart(host, chartOptions(c));
	const rows = state.data.bars.rows;
	const precision = pricePrecision(rows);
	priceSeries = chart.addSeries(LineSeries, {
		color: c.price,
		lineWidth: 2,
		priceLineVisible: false,
		lastValueVisible: true,
		priceFormat: { type: 'price', precision, minMove: 10 ** -precision },
	});
	priceSeries.setData(rows.map(([t, close]) => ({ time: t, value: close })));
	// Log price: $THREE ran 50x in a week, and a linear axis flattens every month after it.
	priceSeries.priceScale().applyOptions({ mode: PriceScaleMode.Logarithmic });
	volumeSeries = chart.addSeries(HistogramSeries, { color: c.vol, priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false }, 1);
	volumeSeries.setData(rows.map(([t, , v]) => ({ time: t, value: v })));
	volumeSeries.priceScale().applyOptions({ mode: PriceScaleMode.Normal });
	const panes = chart.panes();
	if (panes[1]) panes[1].setHeight(150);
	markersPlugin = createSeriesMarkers(priceSeries, []);
	applyMarkers();
	applyRange();

	chart.subscribeCrosshairMove((param) => {
		const m = momentFromEvent(param);
		host.style.cursor = m ? 'pointer' : '';
		if (m) showDetail(m);
		else if (state.selected && momentsById.has(state.selected)) showDetail(momentsById.get(state.selected));
	});
	chart.subscribeClick((param) => {
		const m = momentFromEvent(param);
		if (m) select(m, { scroll: false });
	});

	new MutationObserver(() => {
		const next = themeColors();
		chart.applyOptions(chartOptions(next));
		priceSeries.applyOptions({ color: next.price });
		volumeSeries.applyOptions({ color: next.vol });
		applyMarkers();
	}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

function visibleMoments() {
	return state.data.moments.filter((m) => state.group === 'all' || m.group === state.group);
}

function applyMarkers() {
	if (!markersPlugin) return;
	const c = themeColors();
	const key = state.horizon;
	const shape = { moved: 'arrowUp', rode: 'circle', flat: 'circle', quiet: 'arrowDown' };
	const markers = visibleMoments()
		.filter((m) => m.rank[key]?.verdict)
		.map((m) => {
			const verdict = m.rank[key].verdict;
			return {
				id: m.uid,
				time: m.barTime,
				position: verdict === 'quiet' ? 'belowBar' : 'aboveBar',
				shape: shape[verdict],
				color: c[verdict],
				size: m.group === 'reply' ? 0.6 : verdict === 'moved' ? 1.4 : 1,
			};
		})
		.sort((a, b) => a.time - b.time);
	markersPlugin.setMarkers(markers);
}

// The marker nearest the pointer, measured in pixels from where each marker is
// drawn (its bar's x, a little above or below that bar's close), so a marker a
// few pixels wide is still easy to land on at any zoom.
const HIT_X = 9;
const HIT_Y = 30;
function momentFromEvent(param) {
	if (param?.hoveredObjectId && momentsById.has(param.hoveredObjectId)) return momentsById.get(param.hoveredObjectId);
	const pt = param?.point;
	if (!pt || !chart || param.paneIndex > 0) return null;
	const ts = chart.timeScale();
	let best = null;
	for (const m of visibleMoments()) {
		const verdict = m.rank[state.horizon]?.verdict;
		if (!verdict) continue;
		const x = ts.timeToCoordinate(m.barTime);
		if (x === null || Math.abs(x - pt.x) > HIT_X) continue;
		const y = priceSeries.priceToCoordinate(closeAt.get(m.barTime));
		if (y === null) continue;
		const dy = Math.abs((verdict === 'quiet' ? y + 14 : y - 14) - pt.y);
		if (dy > HIT_Y) continue;
		const d = Math.hypot(x - pt.x, dy / 2);
		if (!best || d < best.d) best = { m, d };
	}
	return best?.m || null;
}

function applyRange() {
	if (!chart) return;
	const rows = state.data.bars.rows;
	if (state.range === 'all') {
		chart.timeScale().fitContent();
		return;
	}
	const to = rows.at(-1)[0];
	chart.timeScale().setVisibleRange({ from: to - Number(state.range) * 86_400, to });
}

function focusMoment(m) {
	if (!chart) return;
	const half = 5 * 86_400;
	const last = state.data.bars.rows.at(-1)[0];
	chart.timeScale().setVisibleRange({ from: m.barTime - half, to: Math.min(last, m.barTime + half) });
	setPressed('f-range', null);
}

// ── detail panel ────────────────────────────────────────────────────────────

function showDetail(m) {
	const key = state.horizon;
	const v = m.volume[key];
	const rank = m.rank[key];
	const box = $('detail');
	const head = el(
		'div',
		{ style: 'display:flex;justify-content:space-between;gap:8px;align-items:center' },
		el('span', { class: 'when', text: `${fmtWhen(m.at)} UTC · ${m.group === 'reply' ? 'reply' : 'post'}${m.posts.length > 1 ? ` · ${m.posts.length} sent within the hour` : ''}` }),
		rank?.verdict ? el('span', { class: `chip ${rank.verdict}`, text: VERDICT_LABEL[rank.verdict] }) : null,
	);
	const stats = v
		? el(
				'dl',
				{},
				el('dt', { text: `Traded, next ${HORIZON_LABEL[key]}` }),
				el('dd', { text: fmtUsd(v.after) }),
				el('dt', { text: 'Usual for those hours' }),
				el('dd', { text: fmtUsd(v.expected) }),
				el('dt', { text: 'Vs usual' }),
				el('dd', { text: `${fmtMultiple(v.lift)} (${fmtPct(v.lift)})` }),
				el('dt', { text: 'Already rising before' }),
				el('dd', { text: v.pre === null ? 'n/a' : fmtPct(v.pre) }),
				el('dt', { text: 'Net of that trend' }),
				el('dd', { text: v.net === null ? 'n/a' : fmtPct(v.net) }),
				el('dt', { text: 'Out-traded ordinary hours' }),
				el('dd', { text: fmtBeat(rank?.percentile) }),
			)
		: el('p', { class: 'hint', text: `Not measured at ${HORIZON_LABEL[key]}: the window runs past the newest volume data, or before a week of history existed.` });
	const posts = el(
		'div',
		{ class: 'postlist' },
		m.posts.map((p) =>
			el(
				'div',
				{ class: 'p' },
				p.excerpt === null
					? el('div', { class: 'ex withheld', text: 'Excerpt withheld: this post names another coin or a token address. Open it on X to read it.' })
					: el('div', { class: 'ex', text: p.excerpt || '(media only)' }),
				el(
					'div',
					{ style: 'display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap' },
					el('span', { class: 'when', text: [p.impressions !== null ? `${fmtCount(p.impressions)} views` : null, p.likes !== null ? `${fmtCount(p.likes)} likes` : null, p.deleted ? 'deleted since' : null].filter(Boolean).join(' · ') }),
					p.deleted ? null : el('a', { class: 'xlink', href: postUrl(p.id), target: '_blank', rel: 'noopener', text: 'Open on X ↗' }),
				),
			),
		),
	);
	box.replaceChildren(head, stats, posts);
}

function select(m, { scroll }) {
	state.selected = m.uid;
	showDetail(m);
	for (const tr of $('rows').querySelectorAll('tr[data-uid]')) tr.setAttribute('aria-selected', String(tr.dataset.uid === m.uid));
	if (scroll) {
		focusMoment(m);
		$('h-chart').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
	}
}

// ── table ───────────────────────────────────────────────────────────────────

function sortValue(m, key) {
	const v = m.volume[state.horizon];
	if (key === 'impressions') return m.impressions ?? -Infinity;
	if (key === 'percentile') return m.rank[state.horizon]?.percentile ?? -Infinity;
	return v?.[key] ?? -Infinity;
}

function renderTable() {
	const key = state.horizon;
	const list = visibleMoments()
		.filter((m) => m.volume[key])
		.filter((m) => state.verdict === 'all' || m.rank[key]?.verdict === state.verdict)
		.sort((a, b) => sortValue(b, state.sort) - sortValue(a, state.sort));
	const sortLabel = { excess: 'extra dollars traded over the usual', lift: 'volume against the usual', net: 'volume net of any rise already under way', percentile: 'share of ordinary hours out-traded', impressions: 'views' };
	$('table-sub').textContent = `${list.length} ${state.group === 'reply' ? 'reply' : state.group === 'post' ? 'post' : ''} moments at the ${HORIZON_LABEL[key]} window, sorted by ${sortLabel[state.sort]}.`.replace('  ', ' ');
	$('table-empty').hidden = list.length > 0;
	const rows = list.slice(0, state.shown).map((m) => {
		const v = m.volume[key];
		const verdict = m.rank[key]?.verdict;
		const first = m.posts[0];
		const text =
			first.excerpt === null
				? el('span', { class: 'muted', text: 'Excerpt withheld (names another coin or a token address)' })
				: first.excerpt || el('span', { class: 'muted', text: '(media only)' });
		const extra = m.posts.length > 1 ? el('span', { class: 'muted', text: ` +${m.posts.length - 1} more` }) : null;
		const tr = el(
			'tr',
			{ 'data-uid': m.uid, tabindex: 0, 'aria-selected': String(state.selected === m.uid) },
			el('td', { class: 'mono', style: 'white-space:nowrap', text: fmtWhen(m.at) }),
			el('td', {}, verdict ? el('span', { class: `chip ${verdict}`, text: VERDICT_LABEL[verdict] }) : ''),
			el('td', { class: 'text' }, text, extra),
			el('td', { class: 'num', text: fmtCount(m.impressions) }),
			el('td', { class: 'num', text: fmtUsd(v.excess) }),
			el('td', { class: 'num', text: fmtMultiple(v.lift) }),
			el('td', { class: 'num', text: v.net === null ? 'n/a' : fmtPct(v.net) }),
			el('td', { class: 'num', text: fmtBeat(m.rank[key]?.percentile) }),
		);
		const pick = () => select(m, { scroll: true });
		tr.addEventListener('click', pick);
		tr.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				pick();
			}
		});
		return tr;
	});
	$('rows').replaceChildren(...rows);
	$('more').hidden = list.length <= state.shown;
	$('more').textContent = `Show ${Math.min(PAGE, list.length - state.shown)} more of ${list.length - state.shown}`;
	for (const b of document.querySelectorAll('th button[data-sort]')) b.setAttribute('aria-sort', b.dataset.sort === state.sort ? 'descending' : 'none');
}

// ── trait comparison ────────────────────────────────────────────────────────

const tip = () => $('tip');
function showTip(e, nodes) {
	const t = tip();
	t.replaceChildren(...nodes);
	t.classList.add('on');
	const x = Math.min(window.innerWidth - t.offsetWidth - 12, e.clientX + 14);
	const y = Math.min(window.innerHeight - t.offsetHeight - 12, e.clientY + 14);
	t.style.left = `${x}px`;
	t.style.top = `${y}px`;
}
const hideTip = () => tip().classList.remove('on');

function renderFeatureList(host, rows, minN) {
	const list = rows.filter((f) => f.with >= minN && f.without >= minN && f.diff !== null && f.ci95);
	if (!list.length) {
		host.replaceChildren(el('div', { class: 'state', text: 'Too few moments to compare traits yet. This fills in as more posts are measured.' }));
		return;
	}
	const lo = Math.min(-0.5, ...list.map((f) => f.ci95[0]));
	const hi = Math.max(0.5, ...list.map((f) => f.ci95[1]));
	const x = (v) => `${((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * 100}%`;
	host.replaceChildren(
		...list.map((f) => {
			const cls = f.clear ? (f.diff > 0 ? 'pos' : 'neg') : 'none';
			const row = el(
				'div',
				{ class: 'frow', 'data-tip': '' },
				el('div', { class: 'lab', title: f.label }, f.label, ' ', el('small', { text: `n=${f.with}` })),
				el(
					'div',
					{ class: 'track' },
					el('i', { class: 'zero', style: `left:${x(0)}` }),
					el('i', { class: 'ci', style: `left:${x(f.ci95[0])};width:calc(${x(f.ci95[1])} - ${x(f.ci95[0])})` }),
					el('i', { class: `pt ${cls}`, style: `left:${x(f.diff)}` }),
				),
				el('div', { class: 'val' }, f.clear ? el('b', { text: fmtMultiple(f.diff) }) : fmtMultiple(f.diff)),
			);
			row.addEventListener('mousemove', (e) =>
				showTip(e, [
					el('div', { style: 'font-weight:600;margin-bottom:4px', text: f.label }),
					el('div', { text: `With it: ${fmtPct(f.medianWith)} vs usual (n=${f.with})` }),
					el('div', { text: `Without: ${fmtPct(f.medianWithout)} vs usual (n=${f.without})` }),
					el('div', { text: `Difference ${fmtMultiple(f.diff)}, 95% interval ${fmtMultiple(f.ci95[0])} to ${fmtMultiple(f.ci95[1])}` }),
					el('div', { style: 'margin-top:4px;color:var(--muted)', text: f.clear ? 'Clear of zero: a real difference.' : 'Interval crosses zero: could be luck.' }),
				]),
			);
			row.addEventListener('mouseleave', hideTip);
			return row;
		}),
	);
}

function renderFeatures() {
	const d = state.data;
	const posts = d.features.posts.filter((f) => !f.key.startsWith('utc_'));
	renderFeatureList($('feat-posts'), posts, 5);
	renderFeatureList($('feat-replies'), d.features.replies, 5);
	$('cap-posts').textContent = `${d.counts.measured} moments. The value is how many times more volume moments with the trait drew; bold ones are clear of luck.`;
	$('cap-replies').textContent = `${d.counts.replyMeasured} moments, each with no timeline post within the hour either side.`;
}

// ── hour of day ─────────────────────────────────────────────────────────────

function renderHours() {
	const blocks = state.data.hourBlocks;
	const vals = blocks.flatMap((b) => [b.posts.medianLift, b.quiet.medianLift]).filter((v) => v !== null);
	const top = Math.max(0.2, ...vals);
	const bottom = Math.min(0, ...vals);
	const span = top - bottom;
	const zeroPct = (top / span) * 100;
	const bar = (cls, v) => {
		if (v === null) return el('div', { class: `hbar ${cls}` });
		const h = (Math.abs(v) / span) * 100;
		const style = v >= 0 ? `top:${zeroPct - h}%;height:${h}%` : `top:${zeroPct}%;height:${h}%`;
		return el('div', { class: `hbar ${cls}` }, el('i', { style }));
	};
	$('hours').replaceChildren(
		...blocks.map((b) => {
			const col = el(
				'div',
				{ class: 'hcol', tabindex: 0, 'aria-label': `${b.utc} UTC: posts ${fmtPct(b.posts.medianLift)} vs usual over ${b.posts.measured} moments, ordinary hours ${fmtPct(b.quiet.medianLift)}` },
				el('div', { class: 'hbars' }, el('i', { class: 'hzero', style: `top:${zeroPct}%` }), bar('post', b.posts.medianLift), bar('ord', b.quiet.medianLift)),
				el('div', { class: 't', text: b.utc.slice(0, 5) }),
			);
			const show = (e) =>
				showTip(e, [
					el('div', { style: 'font-weight:600;margin-bottom:4px', text: `${b.utc} UTC` }),
					el('div', { text: `Posts: ${fmtPct(b.posts.medianLift)} vs usual, net ${fmtPct(b.posts.medianNet)} (n=${b.posts.measured})` }),
					el('div', { text: `Ordinary hours: ${fmtPct(b.quiet.medianLift)} (n=${b.quiet.measured})` }),
				]);
			col.addEventListener('mousemove', show);
			col.addEventListener('mouseleave', hideTip);
			col.addEventListener('focus', () => {
				const r = col.getBoundingClientRect();
				show({ clientX: r.left, clientY: r.top - 80 });
			});
			col.addEventListener('blur', hideTip);
			return col;
		}),
	);
}

function renderMethodSource() {
	const d = state.data;
	$('method-source').replaceChildren(
		'Study run ',
		el('b', { text: d.generatedAt.slice(0, 10) }),
		` over ${d.counts.sends.toLocaleString('en-US')} sends from the X API catalog and archive snapshots, and ${d.bars.rows.length.toLocaleString('en-US')} hours of $THREE volume. `,
		el('a', { href: DATA_URL, style: 'text-decoration:underline' }, 'Download the data'),
		'. For price moves after each post, see the ',
		el('a', { href: `/oracle/coin/${d.mint}`, style: 'text-decoration:underline' }, '$THREE coin page'),
		'.',
	);
}

// ── controls ────────────────────────────────────────────────────────────────

function setPressed(groupId, value) {
	for (const b of $(groupId).querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === value));
}

function bindSeg(groupId, onPick) {
	$(groupId).addEventListener('click', (e) => {
		const b = e.target.closest('button[data-v]');
		if (!b || !state.data) return;
		setPressed(groupId, b.dataset.v);
		onPick(b.dataset.v);
	});
}

bindSeg('f-group', (v) => {
	state.group = v;
	state.shown = PAGE;
	applyMarkers();
	renderTable();
});
bindSeg('f-horizon', (v) => {
	state.horizon = v;
	state.shown = PAGE;
	applyMarkers();
	renderTable();
	if (state.selected && momentsById.has(state.selected)) showDetail(momentsById.get(state.selected));
});
bindSeg('f-range', (v) => {
	state.range = v;
	applyRange();
});
bindSeg('f-verdict', (v) => {
	state.verdict = v;
	state.shown = PAGE;
	renderTable();
});
for (const b of document.querySelectorAll('th button[data-sort]')) {
	b.addEventListener('click', () => {
		if (!state.data) return;
		state.sort = b.dataset.sort;
		state.shown = PAGE;
		renderTable();
	});
}
$('more').addEventListener('click', () => {
	state.shown += PAGE;
	renderTable();
});
$('retry').addEventListener('click', load);

load();
