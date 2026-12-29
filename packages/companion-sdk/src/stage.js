/*
 * Shows deliveries on a web page: one <agent-3d> element (a web component
 * loaded from apiBase) and one speech bubble.
 *
 * Every part is optional at run time. Without WebGL the bubble still appears,
 * and without hosted speech the browser's own voice is used.
 */

const STYLE_ID = 'three-ws-companion-stage-style';
const ELEMENT_SRC = '/agent-3d/latest/agent-3d.js';
const DEFAULT_AVATAR = '/avatars/michelle.glb';
const FADE_MS = 400;
const GAP_MS = 700;
const SPEECH_TIMEOUT_MS = 15_000;
const MAX_CLIP_MS = 60_000;

const CSS = `
.twsc-stage{position:fixed;z-index:2147483000;display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none;transition:opacity .35s ease,transform .35s ease;opacity:0;transform:translateY(12px)}
.twsc-stage[data-visible="1"]{opacity:1;transform:translateY(0)}
.twsc-stage[data-corner="bottom-right"]{right:18px;bottom:18px;align-items:flex-end}
.twsc-stage[data-corner="bottom-left"]{left:18px;bottom:18px;align-items:flex-start}
.twsc-stage[data-corner="top-right"]{right:18px;top:18px;align-items:flex-end}
.twsc-stage[data-corner="top-left"]{left:18px;top:18px;align-items:flex-start}
.twsc-bubble{pointer-events:auto;max-width:340px;background:rgba(18,18,20,.94);color:#f2f4f8;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:14px 16px;font:500 14px/1.5 Inter,system-ui,sans-serif;box-shadow:0 18px 50px rgba(0,0,0,.45);backdrop-filter:blur(10px)}
.twsc-who{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:rgba(242,244,248,.55);margin-bottom:5px}
.twsc-actions{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
.twsc-btn{pointer-events:auto;font:600 12px/1 Inter,system-ui,sans-serif;color:inherit;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:8px;padding:7px 11px;cursor:pointer;transition:background .15s,border-color .15s}
.twsc-btn:hover{background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.3)}
.twsc-btn:focus-visible{outline:2px solid #3b82f6;outline-offset:2px}
.twsc-body{pointer-events:auto;width:220px;height:280px;display:block}
.twsc-stage:not([data-visible="1"]) *{pointer-events:none}
@media (prefers-reduced-motion:reduce){.twsc-stage{transition:none}}
@media (prefers-color-scheme:light){.twsc-bubble{background:rgba(255,255,255,.96);color:#14161a;border-color:rgba(0,0,0,.1);box-shadow:0 18px 50px rgba(0,0,0,.18)}.twsc-who{color:rgba(20,22,26,.55)}.twsc-btn{background:rgba(0,0,0,.05);border-color:rgba(0,0,0,.12)}}
`;

function injectStyle(doc) {
	if (doc.getElementById(STYLE_ID)) return;
	const style = doc.createElement('style');
	style.id = STYLE_ID;
	style.textContent = CSS;
	doc.head.appendChild(style);
}

function loadElement(doc, apiBase) {
	if (customElements.get('agent-3d')) return Promise.resolve(true);
	const src = `${apiBase}${ELEMENT_SRC}`;
	if (!doc.querySelector(`script[src="${src}"]`)) {
		const script = doc.createElement('script');
		script.type = 'module';
		script.src = src;
		doc.head.appendChild(script);
	}
	return customElements.whenDefined('agent-3d').then(() => true).catch(() => false);
}

/** The address if it is a plain web link, otherwise null. Senders choose it. */
function webLink(url) {
	try {
		const { protocol, href } = new URL(url);
		return protocol === 'https:' || protocol === 'http:' ? href : null;
	} catch {
		return null;
	}
}

/** How long a line stays up, scaled to its length. */
export function holdMsFor(text, { base = 5200, perChar = 55, max = 14_000 } = {}) {
	return Math.min(max, base + String(text || '').length * perChar);
}

/**
 * @param {object} options
 * @param {object} [options.client] a createCompanionClient() instance, for listen().
 * @param {string} [options.apiBase='https://three.ws'] origin for the element and voice.
 * @param {'bottom-right'|'bottom-left'|'top-right'|'top-left'} [options.corner]
 * @param {string} [options.defaultAvatarUrl] body used when a sender has none.
 * @param {boolean} [options.voice=true] speak the line as well as showing it.
 * @param {Document} [options.document]
 * @param {(delivery:object) => void} [options.onOpen] clicked "Open". Only
 *   deliveries with an http or https link get that button.
 */
export function createCompanionStage({
	client = null,
	apiBase = 'https://three.ws',
	corner = 'bottom-right',
	defaultAvatarUrl = null,
	voice = true,
	document: doc = typeof document !== 'undefined' ? document : null,
	onOpen = null,
} = {}) {
	if (!doc) throw new Error('createCompanionStage needs a document (browser or Electron renderer)');
	const base = String(apiBase).replace(/\/+$/, '');
	const homeAvatar = defaultAvatarUrl || `${base}${DEFAULT_AVATAR}`;

	injectStyle(doc);

	const root = doc.createElement('div');
	root.className = 'twsc-stage';
	root.dataset.corner = corner;
	root.setAttribute('role', 'status');
	root.setAttribute('aria-live', 'polite');

	const bubble = doc.createElement('div');
	bubble.className = 'twsc-bubble';
	bubble.hidden = true;

	const body = doc.createElement('agent-3d');
	body.className = 'twsc-body';
	body.setAttribute('background', 'transparent');
	body.setAttribute('src', homeAvatar);

	root.append(bubble, body);
	doc.body.appendChild(root);
	loadElement(doc, base);

	let audio = null;
	let audioUrl = null;
	let fadeTimer = null;
	let nextTimer = null;
	let stopStream = null;
	let current = null; // AbortController of the delivery on stage
	let destroyed = false;
	const queue = [];

	function stopAudio() {
		if (audio) {
			audio.pause();
			audio = null;
		}
		if (audioUrl) {
			URL.revokeObjectURL(audioUrl);
			audioUrl = null;
		}
		try {
			window.speechSynthesis?.cancel();
		} catch {
			/* no speech synthesis here */
		}
	}

	async function fetchSpeech(text, voiceId, signal) {
		const request = new AbortController();
		const abort = () => request.abort();
		const timer = setTimeout(abort, SPEECH_TIMEOUT_MS);
		signal.addEventListener('abort', abort, { once: true });
		try {
			const res = await fetch(`${base}/api/tts/speak`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				credentials: 'include',
				body: JSON.stringify({ text, voice: voiceId || 'alloy', format: 'mp3' }),
				signal: request.signal,
			});
			if (!res.ok) throw new Error(`tts ${res.status}`);
			const blob = await res.blob();
			if (!blob.size) throw new Error('empty clip');
			return blob;
		} finally {
			clearTimeout(timer);
			signal.removeEventListener('abort', abort);
		}
	}

	/** Starts speaking. Resolves to { ended }, a promise, when a clip is playing. */
	async function say(text, voiceId, signal) {
		if (!voice) return null;
		try {
			const blob = await fetchSpeech(text, voiceId, signal);
			if (signal.aborted) return null;
			audioUrl = URL.createObjectURL(blob);
			audio = new Audio(audioUrl);
			const clip = audio;
			const ended = new Promise((resolve) => {
				clip.addEventListener('ended', resolve, { once: true });
				clip.addEventListener('error', resolve, { once: true });
			});
			await clip.play();
			return { ended };
		} catch {
			if (signal.aborted) return null; // dismissed, so stay silent
			try {
				window.speechSynthesis?.speak(new SpeechSynthesisUtterance(text));
			} catch {
				/* the bubble still shows the text */
			}
			return null;
		}
	}

	function show(delivery) {
		clearTimeout(fadeTimer); // the previous delivery may still be fading out
		const line = delivery.spoken_line || delivery.title || '';
		bubble.innerHTML = '';
		const who = doc.createElement('div');
		who.className = 'twsc-who';
		who.textContent = delivery.speaker || delivery.sender || 'Your companion';
		const text = doc.createElement('div');
		text.textContent = line;
		bubble.append(who, text);

		const actions = doc.createElement('div');
		actions.className = 'twsc-actions';
		const link = webLink(delivery.url);
		if (link) {
			const open = doc.createElement('button');
			open.type = 'button';
			open.className = 'twsc-btn';
			open.textContent = 'Open';
			open.addEventListener('click', () => (onOpen ? onOpen(delivery) : window.open(link, '_blank', 'noopener')));
			actions.appendChild(open);
		}
		const dismiss = doc.createElement('button');
		dismiss.type = 'button';
		dismiss.className = 'twsc-btn';
		dismiss.textContent = 'Got it';
		dismiss.addEventListener('click', () => hide());
		actions.appendChild(dismiss);
		bubble.appendChild(actions);

		bubble.hidden = false;
		root.dataset.visible = '1';
		const avatar = delivery.avatar_glb_url || homeAvatar;
		if (body.getAttribute('src') !== avatar) body.setAttribute('src', avatar);
	}

	function conceal() {
		clearTimeout(fadeTimer);
		stopAudio();
		root.dataset.visible = '0';
		fadeTimer = setTimeout(() => {
			bubble.hidden = true;
			if (body.getAttribute('src') !== homeAvatar) body.setAttribute('src', homeAvatar);
		}, FADE_MS);
	}

	function hide() {
		// Ends the wait in performNext(), so the queue moves on.
		current?.abort();
		conceal();
	}

	async function performNext() {
		if (current || destroyed) return;
		const item = queue.shift();
		if (!item) return;
		const run = new AbortController();
		const { signal } = run;
		current = run;
		const dismissed = new Promise((resolve) => {
			signal.addEventListener('abort', resolve, { once: true });
		});
		const { delivery, onStart } = item;
		const timers = [];
		const wait = (ms) => new Promise((resolve) => {
			timers.push(setTimeout(resolve, ms));
		});

		try {
			const line = delivery.spoken_line || delivery.title || '';
			show(delivery);
			onStart?.();
			const clip = await Promise.race([say(line, delivery.voice, signal), dismissed]);
			if (!signal.aborted) {
				// Long enough to read, and until the clip is over.
				const spoken = clip?.ended ? Promise.race([clip.ended, wait(MAX_CLIP_MS)]) : null;
				await Promise.race([Promise.all([wait(holdMsFor(line)), spoken]), dismissed]);
			}
		} catch (err) {
			// One malformed delivery must not stop the ones behind it.
			console.error(err);
		}
		for (const timer of timers) clearTimeout(timer);
		if (!signal.aborted) conceal();
		current = null;
		if (queue.length && !destroyed) nextTimer = setTimeout(performNext, GAP_MS);
	}

	function enqueue(delivery, onStart) {
		if (!delivery || typeof delivery !== 'object') throw new TypeError('deliver() needs a delivery object');
		if (destroyed) return;
		queue.push({ delivery, onStart });
		performNext();
	}

	const stage = {
		element: root,

		/** Perform one delivery now, or queue it behind the current one. */
		deliver(delivery) {
			enqueue(delivery);
			return stage;
		},

		/** Subscribe to the live stream and perform everything that arrives. */
		listen({ onError = null } = {}) {
			if (!client) throw new Error('createCompanionStage({ client }) is required to listen()');
			if (destroyed) return stage;
			stopStream?.();
			stopStream = client.stream({
				// Marked when it is performed, not when it is queued: if this page
				// closes first, another device can still deliver it.
				onDelivery: (delivery) => enqueue(delivery, () => {
					client.markDelivered(delivery.id).catch(() => {});
				}),
				onError,
			});
			return stage;
		},

		/** Dismiss the delivery on stage. Queued ones follow. */
		hide,

		/** Remove the stage and stop everything it owns. */
		destroy() {
			destroyed = true;
			queue.length = 0;
			stopStream?.();
			current?.abort();
			clearTimeout(fadeTimer);
			clearTimeout(nextTimer);
			stopAudio();
			root.remove();
		},
	};
	return stage;
}
