import { dot } from './dial.js';

const $ = (id) => document.getElementById(id);
const TOKEN = 'watch-agent-token';
const POLL_MS = 4000;
const REFRESH_MS = 60_000;
const tzOffset = () => new Date().getTimezoneOffset();
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

let token = localStorage.getItem(TOKEN);
let agent = null;
let seen = null;
let watching = 0;
let captionTimer;

async function api(path, body) {
	const res = await fetch(path, {
		method: body ? 'POST' : 'GET',
		headers: {
			...(token ? { authorization: `Bearer ${token}` } : {}),
			...(body ? { 'content-type': 'application/json' } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	const data = await res.json();
	if (res.status === 401) {
		localStorage.removeItem(TOKEN);
		token = null;
		view('pair');
	}
	if (!res.ok) throw new Error(data.message);
	return data;
}

function view(name) {
	watching++;
	$('type').hidden = name === 'pair';
	for (const el of document.querySelectorAll('.view')) el.hidden = el.dataset.name !== name;
}

function caption(text, hold = 7000) {
	clearTimeout(captionTimer);
	$('caption').textContent = text;
	if (hold) captionTimer = setTimeout(() => ($('caption').textContent = ''), hold);
}

function say(text) {
	caption(text);
	agent?.speak?.(text);
	if (!('speechSynthesis' in window)) return;
	speechSynthesis.cancel();
	speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

/* ---------- the dial ---------- */

const svg = (name, attrs) => {
	const el = document.createElementNS('http://www.w3.org/2000/svg', name);
	for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
	return el;
};
const at = (angle, r) => [Math.sin(angle) * r, -Math.cos(angle) * r];
const hand = (angle, from, to, cls) => {
	const [x1, y1] = at(angle, from);
	const [x2, y2] = at(angle, to);
	return svg('line', { x1, y1, x2, y2, class: cls });
};

function drawDial(payments) {
	const now = Date.now();
	const parts = [];
	for (let h = 0; h < 24; h++) parts.push(hand((h / 24) * 2 * Math.PI, h % 6 ? 98 : 95, 101, h % 6 ? 'tick' : 'tick main'));
	parts.push(hand(dot({ time: now, amount: 0 }, { now, tzOffset: tzOffset() }).angle, 86, 101, 'now'));
	for (const p of [...payments].reverse()) {
		const d = dot(p, { now, tzOffset: tzOffset() });
		if (!d) continue;
		const [cx, cy] = at(d.angle, 91);
		const el = svg('circle', { cx, cy, r: d.radius, opacity: d.opacity, class: p.direction });
		if (seen && !seen.has(p.id)) el.classList.add('fresh');
		parts.push(el);
	}
	$('dial').replaceChildren(...parts);
}

async function refresh() {
	if (!token || document.hidden) return;
	try {
		const { payments } = await api('/api/activity');
		drawDial(payments);
		const news = seen && payments.find((p) => p.direction === 'in' && !seen.has(p.id));
		seen = new Set(payments.map((p) => p.id));
		if (news) {
			agent?.playEmote?.('celebrate');
			say(`${news.amount} USDC just came in.`);
		}
	} catch (err) {
		drawDial([]);
		if (!seen) caption(err.message);
	}
}

/* ---------- screens ---------- */

function drawQr(rows) {
	const quiet = 3;
	const size = rows.length + quiet * 2;
	const canvas = $('qr');
	canvas.width = canvas.height = size;
	const g = canvas.getContext('2d');
	g.fillStyle = '#fff';
	g.fillRect(0, 0, size, size);
	g.fillStyle = '#000';
	rows.forEach((row, y) => [...row].forEach((bit, x) => bit === '1' && g.fillRect(x + quiet, y + quiet, 1, 1)));
}

function showCode({ title, qr, waiting, check }) {
	view('code');
	const mine = watching;
	const panel = document.querySelector('[data-name="code"]');
	delete panel.dataset.done;
	$('code-amount').textContent = title;
	$('code-status').textContent = waiting;
	$('qr').hidden = !qr;
	if (qr) drawQr(qr);
	const tick = async () => {
		if (mine !== watching) return;
		try {
			const { done, ended, text, speech } = await check();
			if (mine !== watching) return;
			$('code-status').textContent = text;
			if (done) {
				panel.dataset.done = '';
				agent?.playEmote?.('celebrate');
				say(speech);
				refresh();
			}
			if (done || ended) return;
		} catch (err) {
			if (mine !== watching) return;
			$('code-status').textContent = err.message;
		}
		setTimeout(tick, POLL_MS);
	};
	setTimeout(tick, POLL_MS);
}

const ORDER_ENDED = { EXPIRED: 'This code expired.', FAILED: 'The payment failed.', DEACTIVATED: 'Cancelled.', REFUNDED: 'Refunded.', PARTIALLY_REFUNDED: 'Partly refunded.' };
const orderText = (o) => (o.paid ? 'Paid' : ORDER_ENDED[o.status] || (o.status === 'PROCESSING' ? 'Settling' : o.item));

const showOrder = (order) =>
	showCode({
		title: `$${order.amount}`,
		qr: order.qr,
		waiting: orderText(order),
		check: async () => {
			const { order: next } = await api(`/api/orders/${order.id}`);
			return { done: next.paid, ended: next.status in ORDER_ENDED, text: orderText(next), speech: `$${next.amount} paid.` };
		},
	});

const showTopup = (topup) =>
	showCode({
		title: `+$${topup.amount}`,
		qr: topup.qr,
		waiting: 'Scan with your phone',
		check: async () => {
			const next = await api(`/api/topups/${topup.id}`);
			const text = next.arrived ? 'Added' : next.status === 'FAILED' ? 'Top-up failed. You were not charged.' : next.status === 'NEW' ? 'Scan with your phone' : 'Finish on your phone';
			return { done: next.arrived, ended: next.status === 'FAILED', text, speech: `$${next.amount} added to your wallet.` };
		},
	});

// Two decimals fit the screen; the link has the exact figure.
const short = (amount) => (Number(amount) < 0.01 ? '<0.01' : Number(amount).toFixed(2));

function showActivity({ payments }) {
	view('activity');
	const when = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
	const rows = payments.map((p) => {
		const li = document.createElement('li');
		const a = Object.assign(document.createElement('a'), { href: p.link, target: '_blank', rel: 'noopener' });
		a.append(
			Object.assign(document.createElement('small'), { textContent: when.format(p.time) }),
			Object.assign(document.createElement('span'), { className: p.direction, textContent: `${p.direction === 'in' ? '+' : '−'}${short(p.amount)}` }),
		);
		li.append(a);
		return li;
	});
	if (!rows.length) rows.push(Object.assign(document.createElement('li'), { textContent: 'Nothing here yet. New USDC payments show up on their own.' }));
	$('payments').replaceChildren(...rows);
}

/* ---------- talking ---------- */

async function ask(text) {
	caption(`“${text}”`, 0);
	try {
		const answer = await api('/api/ask', { text, tzOffset: tzOffset() });
		say(answer.say);
		if (answer.order) showOrder(answer.order);
		else if (answer.topup) showTopup(answer.topup);
		else if (answer.show === 'topup') view('amounts');
		else if (answer.show === 'activity') showActivity(answer.activity);
		else view('home');
	} catch (err) {
		caption(err.message);
	}
}

let hearing = null;
function listen() {
	if (hearing) return hearing.stop();
	if (!Recognition) {
		caption('This browser cannot listen. Type instead.');
		return $('words').focus();
	}
	if ('speechSynthesis' in window) speechSynthesis.cancel();
	hearing = new Recognition();
	hearing.lang = 'en-US'; // the command grammar is English
	hearing.interimResults = true;
	let words = '';
	hearing.onresult = (e) => {
		words = [...e.results].map((r) => r[0].transcript).join('');
		caption(words, 0);
	};
	hearing.onerror = (e) => {
		const why = { 'not-allowed': 'Allow the microphone to talk to me.', 'no-speech': 'I did not hear anything.', network: 'Speech recognition is offline.' };
		words = '';
		caption(why[e.error] || 'I could not listen just now.');
	};
	hearing.onend = () => {
		hearing = null;
		$('mic').setAttribute('aria-pressed', 'false');
		if (words) ask(words);
	};
	$('mic').setAttribute('aria-pressed', 'true');
	caption('Listening', 0);
	hearing.start();
}

/* ---------- start ---------- */

function mountAgent(agentId) {
	agent = document.createElement('agent-3d');
	const attrs = { eager: '', framing: 'portrait', 'avatar-chat': 'off', name: 'Watch agent' };
	Object.assign(attrs, agentId ? { 'agent-id': agentId } : { body: 'https://three.ws/avatars/realistic-male.glb' });
	for (const [k, v] of Object.entries(attrs)) agent.setAttribute(k, v);
	agent.addEventListener('agent:ready', () => agent.wave(), { once: true });
	$('stage').append(agent);
}

async function start() {
	view('home');
	if (!agent) {
		const hello = await api('/api/hello');
		mountAgent(hello.agentId);
		caption(hello.sandbox ? 'Hi. This is test mode, so no real money moves.' : 'Hi. What do you need?');
	}
	drawDial([]);
	refresh();
}

document.addEventListener('click', (e) => {
	const words = e.target.closest('[data-say]')?.dataset.say;
	if (words) ask(words);
	else if (e.target.closest('.back')) view('home');
});
$('mic').addEventListener('click', listen);
$('type').addEventListener('submit', (e) => {
	e.preventDefault();
	const text = $('words').value.trim();
	if (text) ask(text);
	$('words').value = '';
});
$('pair').addEventListener('submit', async (e) => {
	e.preventDefault();
	try {
		({ token } = await api('/api/pair', { code: $('pin').value.trim() }));
		localStorage.setItem(TOKEN, token);
		await start();
	} catch (err) {
		$('pair-error').textContent = err.message;
		$('pin').select();
	}
});
document.addEventListener('visibilitychange', refresh);
setInterval(refresh, REFRESH_MS);
$('voice-note').hidden = Boolean(Recognition);
if (token) start().catch((err) => caption(err.message, 0));
else view('pair');
