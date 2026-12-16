import { encode } from './uqr.js';

const $ = (id) => document.getElementById(id);
const el = (tag, className, textContent) => Object.assign(document.createElement(tag), { className, textContent });
const dollars = (amount) => `${amount.replace(/\.00$/, '')} dollar${Number(amount) === 1 ? '' : 's'}`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

if (!/^#[0-9a-f]{32}$/.test(location.hash)) {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	history.replaceState(null, '', `#${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`);
}
const room = location.hash.slice(1);
const address = `${location.origin}/mcp/${room}`;
let socket;
let sound = false;
let rehearsing = false;
let asking = null; // the approval on screen, if any
let hearing = null;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

/* ---------- the agent ---------- */

const agent = document.createElement('agent-3d');
for (const [k, v] of Object.entries({ eager: '', name: 'Stage agent', 'avatar-chat': 'off', body: 'https://three.ws/cdn/u/875e9ed6-b2d6-4362-b6a5-d0cf1e52fcf5/draft-4mrqn5/mpz52sbb.glb' })) agent.setAttribute(k, v);
agent.addEventListener('agent:ready', () => agent.wave(), { once: true });
$('body').append(agent);

function say(text) {
	$('line').textContent = text;
	agent.speak?.(text);
	if (!sound) return;
	speechSynthesis.cancel();
	speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

/* ---------- cards ---------- */

function card(...children) {
	if (rehearsing) children.unshift(el('p', 'tag', 'Rehearsal. Nothing here is real.'));
	const next = $('card').cloneNode(false); // a fresh element replays the entrance
	next.hidden = false;
	next.append(...children);
	$('card').replaceWith(next);
	$('setup').hidden = true;
	$('clear').hidden = false;
	if (innerWidth <= 800) next.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
const proof = (checked, yes, no) => el('p', checked ? 'checked' : 'told', checked ? yes : no);

function qr(rows) {
	const quiet = 2;
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = rows.length + quiet * 2;
	canvas.setAttribute('role', 'img');
	canvas.setAttribute('aria-label', 'Code to scan and pay');
	const g = canvas.getContext('2d');
	rows.forEach((row, y) => [...row].forEach((bit, x) => bit === '1' && g.fillRect(x + quiet, y + quiet, 1, 1)));
	return canvas;
}

const tell = (message) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));

const show = {
	people({ count }) {
		$('people').textContent = count > 1 ? `${count} screens on this stage.` : '';
	},
	wave() {
		agent.wave?.();
		say('Hello, everyone.');
	},
	rehearse: () => rehearse(),
	clear() {
		asking = null;
		$('card').hidden = true;
		$('clear').hidden = true;
		$('setup').hidden = false;
		say('What next?');
	},
	object({ title, glb }) {
		const model = document.createElement('model-viewer');
		for (const [k, v] of Object.entries({ src: glb, alt: title, 'camera-controls': '', 'shadow-intensity': '1', 'interaction-prompt': 'none', 'touch-action': 'pan-y' })) model.setAttribute(k, v);
		let sent = 0;
		model.addEventListener('camera-change', (e) => {
			if (e.detail.source !== 'user-interaction' || Date.now() - sent < 80) return;
			sent = Date.now();
			const { theta, phi } = model.getCameraOrbit();
			tell({ type: 'turn', theta, phi });
		});
		model.addEventListener('error', () => say('That model did not load. Try another word.'));
		card(model, el('p', '', title), el('p', 'told', 'Turn it, and it turns on every screen. From the free three.ws library.'));
		say(`Here is ${title}.`);
	},
	turn({ theta, phi }) {
		const model = document.querySelector('.card model-viewer');
		if (model) model.cameraOrbit = `${theta}rad ${phi}rad auto`;
	},
	connected({ name }) {
		$('state').textContent = `${name} is connected.`;
		agent.wave?.();
		say('Your assistant is here. What are we selling?');
	},
	say: ({ text }) => say(text),
	checkout({ url, amount, item, checked, qr: rows }) {
		const link = Object.assign(el('a', '', 'Open the payment page'), { href: url, target: '_blank', rel: 'noopener' });
		const last = el('p', '', '');
		last.append(link);
		card(
			el('div', 'amount', amount ? `$${amount}` : 'Scan to pay'),
			...(item ? [el('p', '', item)] : []),
			...(rows ? [qr(rows)] : []),
			proof(checked, 'Amount checked with Coinbase', amount ? 'Amount as told by your assistant' : 'Coinbase shows the amount when you open it'),
			...(rehearsing ? [] : [last]),
		);
		say(amount ? `That is ${dollars(amount)}${item ? ` for ${item}` : ''}. Scan to pay.` : 'Scan this to pay.');
	},
	approval({ id, amount, to, reason }) {
		const row = el('div', 'row', '');
		const decide = (status) => {
			asking = null;
			hearing?.abort();
			row.remove();
			if (rehearsing) return show.decided({ status });
			socket.send(JSON.stringify({ type: 'decide', id, status }));
		};
		for (const [label, status, main] of [['Approve', 'approved', true], ['Decline', 'declined', false]]) {
			const button = el('button', main ? 'main' : '', label);
			button.type = 'button';
			button.addEventListener('click', () => decide(status));
			row.append(button);
		}
		asking = decide;
		if (Recognition) {
			const talk = el('button', '', 'Answer out loud');
			talk.type = 'button';
			talk.addEventListener('click', () => listen(talk));
			row.append(talk);
		}
		card(el('div', 'amount', `$${amount}`), el('p', '', `to ${to}`), ...(reason ? [el('p', 'told', reason)] : []), row);
		say(`Someone wants to send ${dollars(amount)} to ${to}. OK with you?`);
	},
	decided({ status }) {
		asking = null;
		document.querySelector('.card .row')?.remove();
		$('card').append(el('p', status === 'approved' ? 'checked' : 'told', status === 'approved' ? 'Approved' : 'Declined'));
		say(status === 'approved' ? 'Approved. I told your assistant.' : 'Declined. Nothing should be sent.');
	},
	payout({ amount, to, checked, tx }) {
		const parts = [el('div', 'coin', '$'), el('div', 'amount', `$${amount}`), el('p', '', `sent to ${to}`), proof(checked, 'Confirmed on Base', 'As told by your assistant')];
		if (tx) {
			const p = el('p', '', '');
			p.append(Object.assign(el('a', '', 'See the transaction'), { href: `https://basescan.org/tx/${tx}`, target: '_blank', rel: 'noopener' }));
			parts.push(p);
		}
		card(...parts);
		agent.playEmote?.('celebrate');
		say(`Done. ${dollars(amount)} went to ${to}.`);
	},
};

/* ---------- answering out loud ---------- */

/** Only a clear answer counts. Anything mixed or unsure leaves the question open. */
function verdict(words) {
	const yes = /\b(yes|yep|yeah|approve|approved|go ahead)\b/i.test(words);
	const no = /\b(no|nope|not|don'?t|decline|declined|stop|wait|cancel)\b/i.test(words);
	return yes === no ? null : yes ? 'approved' : 'declined';
}

function listen(button) {
	if (hearing) return;
	window.speechSynthesis?.cancel(); // or it would hear itself
	hearing = new Recognition();
	hearing.lang = 'en-US';
	let words = '';
	hearing.onresult = (e) => (words = e.results[0][0].transcript);
	hearing.onerror = (e) => {
		if (e.error === 'not-allowed') $('line').textContent = 'Allow the microphone, or use the buttons.';
	};
	hearing.onend = () => {
		hearing = null;
		button.textContent = 'Answer out loud';
		if (!asking || !words) return;
		const status = verdict(words);
		if (status) asking(status);
		else say(`I heard "${words}". Please say yes or no.`);
	};
	button.textContent = 'Listening';
	hearing.start();
}

/* ---------- connection ---------- */

let retry = 0;
function connect() {
	socket = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws/${room}`);
	socket.onopen = () => {
		retry = 0;
		$('state').textContent = 'Ready. Waiting for your assistant.';
	};
	socket.onmessage = ({ data }) => {
		const event = JSON.parse(data);
		if (!['people', 'turn', 'wave', 'rehearse'].includes(event.type)) rehearsing = false;
		// Nothing may cover a question that is still waiting for an answer.
		if (asking && ['object', 'checkout', 'payout', 'clear', 'rehearse'].includes(event.type)) return;
		if (Object.hasOwn(show, event.type)) show[event.type](event);
	};
	socket.onclose = () => {
		$('state').textContent = 'Lost the connection. Reconnecting.';
		setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
	};
}
connect();

/* ---------- controls ---------- */

$('address').textContent = address;
$('copy').addEventListener('click', async () => {
	try {
		await navigator.clipboard.writeText(address);
		$('copy').textContent = 'Copied';
	} catch {
		getSelection().selectAllChildren($('address'));
		$('copy').textContent = 'Press copy';
	}
	setTimeout(() => ($('copy').textContent = 'Copy'), 1500);
});

function setSound(on) {
	sound = on && 'speechSynthesis' in window;
	$('sound').setAttribute('aria-pressed', String(sound));
	$('sound').textContent = sound ? 'Turn sound off' : 'Turn sound on';
	if (!sound) window.speechSynthesis?.cancel();
}
$('sound').addEventListener('click', () => {
	setSound(!sound);
	if (sound) say('I can talk now.');
});

function inviteButton() {
	const button = el('button', 'main', 'Copy invite link');
	button.type = 'button';
	button.addEventListener('click', async () => {
		try {
			await navigator.clipboard.writeText(location.href);
			button.textContent = 'Copied';
		} catch {
			prompt('Copy this link', location.href);
		}
	});
	return button;
}

$('share').addEventListener('click', () => {
	if (asking) return say('Answer this one first.');
	const rows = encode(location.href, { border: 0 }).data.map((row) => row.map(Number).join(''));
	card(el('p', '', 'Scan to join this stage'), qr(rows), inviteButton(), el('p', 'told', 'Everyone who joins sees the same thing. They can also approve, so only invite people you trust.'));
	say('Scan this to bring me along.');
});

$('wave').addEventListener('click', () => tell({ type: 'wave' }));
$('clear').addEventListener('click', () => (asking ? say('Answer this one first.') : tell({ type: 'clear' })));
$('find').addEventListener('submit', (e) => {
	e.preventDefault();
	if (asking) return say('Answer this one first.');
	$('line').textContent = 'Looking.';
	tell({ type: 'find', what: $('what').value });
	$('what').value = '';
});
$('rehearse').addEventListener('click', () => {
	if (asking) return say('Answer this one first.');
	setSound(true);
	tell({ type: 'rehearse' }); // starts on every screen at once
});

async function rehearse() {
	if (rehearsing || asking) return;
	$('rehearse').disabled = true;
	const steps = [
		[() => show.checkout({ amount: '5.00', item: 'coffee', checked: false, url: '#' }), 6000],
		[() => show.approval({ amount: '25.00', to: 'Sam', reason: 'Event photos' }), 5000],
		[() => document.querySelector('.card .row .main')?.click(), 3500],
		[() => show.payout({ amount: '25.00', to: 'Sam', checked: false }), 5000],
	];
	rehearsing = true;
	for (const [step, ms] of steps) {
		if (!rehearsing) break; // something real arrived
		step();
		await wait(ms);
	}
	if (rehearsing) {
		rehearsing = false;
		$('card').hidden = true;
		$('clear').hidden = true;
		$('setup').hidden = false;
		say('Your turn. Connect your assistant.');
	}
	$('rehearse').disabled = false;
}

$('paste').addEventListener('submit', async (e) => {
	e.preventDefault();
	const url = $('link').value;
	try {
		const res = await fetch(address, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_checkout', arguments: { url } } }),
		});
		const { result } = await res.json();
		if (result.isError) say(result.content[0].text);
		else $('link').value = '';
	} catch {
		say('I could not reach the stage server. Try again.');
	}
});
