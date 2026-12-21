/**
 * The page inside an X post: /embed/card, rendered by api/x-card.js.
 *
 * The server has already drawn the name, the picture and the buttons, so this
 * script only brings the body in and wires three buttons to it. It keeps no
 * state, reads no storage and calls no API: X may load the frame with an opaque
 * origin, where cookies and storage throw, and a card has nothing to remember.
 */

import { createStage } from './instant-agent-stage.js';
import { log } from './shared/log.js';

// The breathing idle is a tenth the size of the default one, which matters in a feed.
const RESTING = 'av-idle-breath';
// The manifest's own "wave" is a hip sway that never lifts an arm, so the card
// uses the greeting from the motion library (CC0, Mesh2Motion), a real wave.
const GREETING = {
	name: 'greeting',
	url: 'https://three.ws/cdn/animations/library/clips/m2m-addon-greeting.json?v=7f2a2aae8d0a',
	loop: false,
};
const MOVES = {
	wave: { clip: GREETING.name, resting: RESTING },
	dance: { clip: 'dance', resting: RESTING, loop: true },
};

const card = JSON.parse(document.getElementById('card-data').textContent);
const body = document.body;
const moves = [...document.querySelectorAll('[data-move]')];
const spin = document.getElementById('spin');
const retry = document.getElementById('retry');

// A picture that did not load is worse than none: drop its broken-image icon.
// (No inline handler: the page's CSP allows none.)
const poster = document.getElementById('poster');
if (poster?.complete && !poster.naturalWidth) poster.remove();
else poster?.addEventListener('error', () => poster.remove());

let stage = null;

function setState(state) {
	body.dataset.state = state;
}

/** Light the button whose clip is playing. Fires when a wave settles too. */
function showClip(name) {
	for (const btn of moves) btn.setAttribute('aria-pressed', String(MOVES[btn.dataset.move].clip === name));
}

function showSpin(on, own) {
	spin.setAttribute('aria-pressed', String(on));
	spin.textContent = own ? (on ? 'Pause' : 'Play') : on ? 'Stop' : 'Spin';
}

async function load() {
	setState('loading');
	try {
		stage ??= await createStage(document.getElementById('stage'), {
			environment: null, // skip the lighting file: over a megabyte for a card
			zoom: false, // the wheel belongs to the timeline
			headroom: 0.1, // the name
			footroom: 0.16, // the buttons
			clips: [GREETING],
			onClip: showClip,
		});
		// No WebGL here: the picture and the links are still a complete card.
		if (!stage) return setState('still');
		const loaded = await stage.loadBody(
			card.model,
			{ clip: GREETING.name, label: 'Wave', resting: RESTING },
			{ anyModel: card.kind === 'model', onBodyReady: () => setState('ready') },
		);
		const canMove = loaded.posable && !loaded.ownMotion;
		for (const btn of moves) {
			btn.hidden = !canMove;
			btn.disabled = !canMove;
		}
		spin.hidden = canMove;
		if (!canMove) {
			const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
			stage.spin(!still);
			showSpin(!still, loaded.ownMotion);
			spin.onclick = () => {
				const on = spin.getAttribute('aria-pressed') !== 'true';
				stage.spin(on);
				showSpin(on, loaded.ownMotion);
			};
		} else {
			stage.spin(false); // stay facing whoever is watching
			stage.warm(['dance']).catch(() => {}); // the tap itself retries and reports
		}
	} catch (err) {
		log.warn('[x-card] load failed', err);
		setState('error');
	}
}

for (const btn of moves) {
	btn.addEventListener('click', async () => {
		const move = MOVES[btn.dataset.move];
		// A second tap on a running loop brings the body back to rest.
		const stop = move.loop && btn.getAttribute('aria-pressed') === 'true';
		const played = await stage.play(stop ? { clip: RESTING, resting: RESTING } : move);
		if (!played && !stop) btn.disabled = true;
	});
}
retry.addEventListener('click', load);

load();
