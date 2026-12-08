// /sign-language: the dedicated home for three.ws's signing avatars.
//
// A live avatar that signs on arrival, an input that spells or signs anything
// you type, a webcam demo that transcribes your own fingerspelling, and a plain
// explanation of what works today. This is the front door for the feature that
// otherwise lives inside the Animation Studio panel and the chat toggles.
//
// The 3D + animation stack is the same PoseStage the studio uses; SignSpeaker
// (src/sign-speech.js) drives it exactly like a text-to-speech engine.

import { PoseStage } from './avatar-pose.js';
import { SignSpeaker, scaledTiming } from './sign-speech.js';
import { normalizeWord } from './fingerspelling.js';
import { signGloss, signLookup } from './sign-dictionary.js';
import { DEFAULT_PACK_ID, servablePacks } from './sign-packs/index.js';
import { initSignApiConsole } from './sign-api-console.js';
import { buildRigPicker, loadSignPrefs, resolveRig, saveSignPrefs } from './sign-avatars.js';
import { log } from './shared/log.js';

// Signing speed. Learners and many Deaf viewers want it slower, and signing is
// content, so it cannot simply be reduced away like decorative motion.
const SPEEDS = [
	{ label: '0.5×', rate: 0.5 },
	{ label: '0.75×', rate: 0.75 },
	{ label: '1×', rate: 1 },
];

// Phrases the hero cycles through so a first-time visitor immediately sees the
// avatar signing real content, not a static pose. Each mixes lexical signs with
// fingerspelling, which is what the feature actually does.
const DEMO_PHRASES = ['HELLO', 'HAPPY TO MEET YOU', 'WELCOME TO THREE WS', 'THANK YOU YALL'];

const $ = (sel, root = document) => root.querySelector(sel);

async function boot() {
	const stageHost = $('#sl-stage');
	if (!stageHost) return;

	// Speed, hand, and rig survive a reload and carry across every sign surface:
	// a left-handed signer should not have to re-declare themselves per page.
	const prefs = loadSignPrefs();
	let avatar = resolveRig(prefs);
	let stage = null;
	let speaker = null;
	let heroTimer = 0;
	let heroIndex = 0;
	let heroActive = true;

	const status = $('#sl-status');
	const setStatus = (msg) => {
		if (status) status.textContent = msg || '';
	};

	// The stage is a several-MB GLB over the network, so it has the same states
	// as any other fetch. Every control reads `signingState` before it tries to
	// sign, which is what keeps a click during the download from being a dead
	// one: it queues instead.
	const stageWrap = $('#sl-stage-wrap');
	const stageFallback = $('#sl-stage-fallback');
	const stageMsg = $('#sl-stage-msg');
	/** @type {'loading'|'ready'|'mute'|'error'} */
	let signingState = 'loading';
	const setStageState = (state, message = '') => {
		signingState = state;
		if (stageWrap) stageWrap.dataset.state = state;
		if (stageFallback) stageFallback.hidden = state !== 'error';
		if (stageMsg) stageMsg.textContent = message;
	};
	/** A phrase asked for before the avatar was ready, performed on arrival. */
	let pending = null;

	// Speed and dominant hand are baked into the compiled clips, so changing
	// either rebuilds the speaker (cheap: the vocabulary is compiled lazily and
	// cached per setting).
	let rate = SPEEDS.some((s) => s.rate === prefs.rate) ? prefs.rate : 1;
	let dominant = prefs.dominant === 'Left' ? 'Left' : 'Right';

	// Sign language. Only packs whose signs fluent reviewers approved are
	// offered (servablePacks), so with ASL alone the selector stays hidden and
	// the page is exactly what it always was. A pack without its own manual
	// alphabet never fingerspells: words it has no reviewed sign for are named,
	// not spelled in ASL letters that belong to another language.
	const packs = servablePacks();
	const askedLang = new URLSearchParams(location.search).get('lang')?.toLowerCase();
	let pack = packs.find((p) => p.id === askedLang) ?? packs.find((p) => p.id === DEFAULT_PACK_ID) ?? packs[0];
	const isDefaultPack = () => pack.id === DEFAULT_PACK_ID;
	const speakOpts = () => (isDefaultPack() ? {} : { pack, spell: pack.alphabet === 'asl-manual' });
	// The hero's demo phrases are ASL glosses; in another language the avatar
	// waits for the visitor instead of looping words it may have no sign for.
	if (!isDefaultPack()) heroActive = false;
	/** The last thing signed, so a settings change can show itself immediately. */
	let lastPhrase = null;
	const rebuildSpeaker = () => {
		if (!stage?.anim) return;
		speaker?.cancel();
		speaker = new SignSpeaker({
			manager: stage.anim,
			dominant,
			signs: isDefaultPack() ? signLookup({ dominant, rate }) : signLookup({ dominant, rate, pack }),
			timing: rate === 1 ? null : scaledTiming(rate),
		});
	};
	const replay = async () => {
		if (!speaker || !lastPhrase) return;
		try {
			const result = await speaker.speak(lastPhrase, speakOpts());
			if (!result.superseded) setStatus(describeResult(result));
		} catch {
			/* a superseded replay is not an error worth surfacing */
		}
	};
	const applySetting = (fn) => {
		fn();
		saveSignPrefs({ rate, dominant, avatar: avatar.id });
		rebuildSpeaker();
		replay();
	};
	const setRate = (value) => applySetting(() => { rate = value; });
	const setDominant = (value) => applySetting(() => { dominant = value; });

	// Tell the visitor which words were SIGNED and which were spelled: the
	// distinction is the whole point of having a dictionary.
	const describeResult = ({ signed, spelled, unsupported }) => {
		const parts = [];
		if (signed?.length) parts.push(`signed ${signed.map((w) => w.toLowerCase()).join(', ')}`);
		if (spelled?.length) parts.push(`spelled ${spelled.map((w) => w.toLowerCase()).join(', ')}`);
		if (unsupported?.length) {
			parts.push(`no reviewed ${pack.name} sign yet for ${unsupported.map((w) => w.toLowerCase()).join(', ')}`);
		}
		return parts.length ? parts.join(' · ') : 'Type anything and watch the avatar sign it.';
	};

	/** Mount (or remount) the hero on the current rig. Returns whether it signs. */
	const mountStage = async () => {
		clearTimeout(heroTimer);
		speaker?.cancel();
		speaker = null;
		stage?.dispose();
		setStageState('loading');
		setStatus(`Loading ${avatar.label}…`);
		// Full-body framing: the whole avatar stays in frame, and the orbit
		// controls let anyone zoom into the signing space when they want detail.
		stage = new PoseStage(stageHost, {
			glbUrl: avatar.url,
			label: 'A 3D avatar signing in American Sign Language',
		});
		try {
			const { supported } = await stage.mount();
			stage.start();
			if (!supported) {
				setStageState('mute');
				setStatus(`${avatar.label} can’t sign: it has no usable skeleton. Pick another avatar, or compile the signing over HTTP below.`);
				return false;
			}
			rebuildSpeaker();
			setStageState('ready');
			return true;
		} catch (err) {
			log.warn('[sign-language] stage mount failed', err?.message);
			// A failed mount is a network failure like any other, so it gets a
			// way back rather than a permanently dead box.
			setStageState(
				'error',
				'The 3D preview did not load. That is usually the network, so a retry fixes it; the sign API below runs on the server and works either way.',
			);
			setStatus('');
			return false;
		}
	};

	// ── Hero auto-signing loop ────────────────────────────────────────────────
	// Signing is content, so it is never disabled: but auto-PLAYING on arrival
	// is motion the visitor did not ask for. Under prefers-reduced-motion the
	// hero waits for an explicit action (typing, a chip, a vocab word) instead
	// of looping on its own.
	const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
	async function heroTick() {
		if (!heroActive || !speaker) return;
		const phrase = DEMO_PHRASES[heroIndex % DEMO_PHRASES.length];
		heroIndex++;
		setStatus(`Signing: “${phrase.toLowerCase()}”`);
		try {
			const { clip } = await speaker.speak(phrase, speakOpts());
			heroTimer = window.setTimeout(heroTick, clip.duration * 1000 + 1400);
		} catch {
			heroTimer = window.setTimeout(heroTick, 3000);
		}
	}
	const stopHero = () => {
		heroActive = false;
		clearTimeout(heroTimer);
		speaker?.cancel();
	};

	// ── Spell-anything input ──────────────────────────────────────────────────
	const spellInput = $('#sl-spell-input');
	const spellBtn = $('#sl-spell-btn');

	// Why the avatar cannot sign right now, phrased as something to do about it.
	const unavailableReason = () =>
		signingState === 'mute'
			? `${avatar.label} has no signing skeleton. Pick another avatar above, or compile this over HTTP in the sign API below.`
			: 'The 3D preview did not load. Retry it above, or compile this over HTTP in the sign API below.';

	/**
	 * Sign a phrase in whatever state the stage is in: queue it while the GLB
	 * is still downloading, and say why when it cannot be performed at all.
	 * @param {string} phrase
	 * @param {{ label?: string, onSettled?: () => void }} [opts] `label` replaces
	 *   the default "Signing: …" line; `onSettled` runs once the clip is over.
	 * @returns {Promise<boolean>} whether it was performed now.
	 */
	const requestSign = async (phrase, opts = {}) => {
		lastPhrase = phrase;
		syncShare();
		if (signingState === 'loading') {
			pending = { phrase, opts };
			setStatus(`Loading the avatar: it signs “${phrase.trim().toLowerCase()}” as soon as it arrives.`);
			return false;
		}
		if (!speaker) {
			setStatus(unavailableReason());
			opts.onSettled?.();
			return false;
		}
		setStatus(opts.label || `Signing: “${phrase.trim().toLowerCase()}”`);
		try {
			const result = await speaker.speak(phrase, speakOpts());
			if (!result.superseded) setStatus(describeResult(result));
			opts.onSettled?.();
			return true;
		} catch (e) {
			setStatus(e?.message || 'Could not sign that.');
			opts.onSettled?.();
			return false;
		}
	};

	/** Perform whatever was asked for while the avatar was still loading. */
	const flushPending = async () => {
		if (!pending) return false;
		const { phrase, opts } = pending;
		pending = null;
		await requestSign(phrase, opts);
		return true;
	};

	const spellIt = async () => {
		const raw = spellInput.value.trim();
		if (!normalizeWord(raw)) {
			setStatus('Type letters or numbers to sign.');
			return;
		}
		stopHero();
		await requestSign(raw);
	};
	spellBtn?.addEventListener('click', spellIt);
	spellInput?.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') {
			e.preventDefault();
			spellIt();
		}
	});
	// "/" focuses the input from anywhere on the page, the way search boxes do.
	document.addEventListener('keydown', (e) => {
		const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
		if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && spellInput) {
			e.preventDefault();
			spellInput.focus();
		}
	});

	// ── Share the signed phrase ───────────────────────────────────────────────
	// Every phrase is a URL (?say=), so anything the avatar just signed can be
	// handed to someone else as a link that signs on arrival.
	const shareBtn = $('#sl-share-btn');
	const shareUrl = () =>
		`${location.origin}/sign-language?say=${encodeURIComponent(lastPhrase.trim())}${isDefaultPack() ? '' : `&lang=${pack.id}`}`;
	const syncShare = () => {
		if (shareBtn) shareBtn.hidden = !lastPhrase || !normalizeWord(lastPhrase);
	};
	shareBtn?.addEventListener('click', async () => {
		if (!lastPhrase) return;
		const url = shareUrl();
		try {
			if (navigator.share) {
				await navigator.share({ title: 'Watch this signed in ASL', url });
				setStatus('Shared.');
			} else {
				await navigator.clipboard.writeText(url);
				setStatus('Link copied. Anyone who opens it sees this signed.');
			}
		} catch (e) {
			if (e?.name !== 'AbortError') setStatus('Could not share: copy the URL from the address bar.');
		}
	});
	// Quick-phrase chips.
	document.querySelectorAll('[data-sl-phrase]').forEach((chip) => {
		chip.addEventListener('click', () => {
			if (spellInput) spellInput.value = chip.dataset.slPhrase;
			spellIt();
		});
	});

	// ── Signing speed, dominant hand, and hero rig ────────────────────────────
	/** A pill group: one button per option, exactly one pressed at a time. */
	const buildOptions = (hostSel, options, pressed, onPick) => {
		const host = $(hostSel);
		if (!host) return;
		options.forEach((option) => {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'sl-opt';
			btn.textContent = option.label;
			btn.setAttribute('aria-pressed', String(pressed(option)));
			btn.addEventListener('click', () => {
				host.querySelectorAll('.sl-opt').forEach((b) => b.setAttribute('aria-pressed', 'false'));
				btn.setAttribute('aria-pressed', 'true');
				onPick(option);
			});
			host.appendChild(btn);
		});
	};

	/** Move the pressed state in a pill group to whichever button `match` picks. */
	const syncPills = (hostSel, match) => {
		$(hostSel)
			?.querySelectorAll('.sl-opt')
			.forEach((btn) => btn.setAttribute('aria-pressed', String(match(btn))));
	};

	buildOptions('#sl-speed', SPEEDS, (s) => s.rate === rate, (s) => setRate(s.rate));
	buildOptions(
		'#sl-hand',
		[
			{ label: 'Right-handed', side: 'Right' },
			{ label: 'Left-handed', side: 'Left' },
		],
		(o) => o.side === dominant,
		(o) => setDominant(o.side),
	);
	// Switching rigs replaces the whole stage: the clips are rig-independent
	// (they retarget on attach), so the speaker just rebuilds against the new
	// skeleton and whatever was signing resumes on the new avatar. That is why
	// any avatar on three.ws can take the hero's place, not only the two rigs
	// that ship with it.
	buildRigPicker({
		host: '#sl-rig',
		optionClass: 'sl-opt',
		active: avatar,
		onStatus: setStatus,
		apply: async (picked) => {
			const previous = avatar;
			avatar = picked;
			saveSignPrefs({ rate, dominant, avatar: avatar.id });
			setStatus('Loading avatar…');
			if (!(await mountStage())) {
				// A rig with no usable skeleton cannot sign, and leaving a mute
				// avatar on stage would read as the feature being broken. Put the
				// working one back and say which one is signing.
				avatar = previous;
				saveSignPrefs({ avatar: avatar.id });
				const restored = await mountStage();
				setStatus(`${picked.label} can’t sign: it has no usable skeleton. ${previous.label} is back on stage.`);
				if (restored && heroActive && !reducedMotion) heroTick();
				return false;
			}
			if (picked.id === 'expressive') {
				setStatus('This avatar has a face: questions raise the brows, negation furrows them.');
			} else if (picked.custom) {
				setStatus(`${picked.label} is signing. Speed and signing hand carry over.`);
			}
			if (heroActive && !reducedMotion) heroTick();
			else replay();
			return true;
		},
	});

	// ── Vocabulary: every word with a real sign, playable ─────────────────────
	const vocabHost = $('#sl-vocab-chips');
	const renderVocab = () => {
		if (!vocabHost) return;
		vocabHost.replaceChildren();
		const words = Object.keys(pack.signs).sort();
		let active = null;
		for (const word of words) {
			const chip = document.createElement('button');
			chip.type = 'button';
			chip.className = 'sl-vocab-chip';
			// No role="listitem": overriding a button's role forbids aria-pressed
			// (axe aria-allowed-attr, critical). The host is a role="group" with an
			// aria-label instead of a faked list.
			chip.setAttribute('aria-pressed', 'false');
			chip.textContent = word.toLowerCase();
			const gloss = signGloss(word, pack);
			if (gloss) chip.title = gloss;
			chip.addEventListener('click', () => {
				stopHero();
				active?.setAttribute('aria-pressed', 'false');
				active = chip;
				chip.setAttribute('aria-pressed', 'true');
				requestSign(word, {
					label: gloss ? `${word.toLowerCase()}: ${gloss}` : `Signing “${word.toLowerCase()}”`,
					onSettled: () => chip.setAttribute('aria-pressed', 'false'),
				});
			});
			vocabHost.appendChild(chip);
		}
	};
	renderVocab();

	// ── Language selector ─────────────────────────────────────────────────────
	const langBox = $('#sl-lang');
	const langSelect = $('#sl-lang-select');
	const langCoverage = $('#sl-lang-coverage');
	const syncLangCoverage = () => {
		if (!langCoverage) return;
		langCoverage.textContent = isDefaultPack()
			? ''
			: `${pack.review.approved} of ${pack.review.total} signs reviewed by fluent signers`;
	};
	if (langBox && langSelect && packs.length > 1) {
		for (const p of packs) {
			const option = document.createElement('option');
			option.value = p.id;
			option.textContent = p.name;
			langSelect.appendChild(option);
		}
		langSelect.value = pack.id;
		langBox.hidden = false;
		syncLangCoverage();
		langSelect.addEventListener('change', () => {
			pack = packs.find((p) => p.id === langSelect.value) ?? pack;
			const url = new URL(location.href);
			if (isDefaultPack()) url.searchParams.delete('lang');
			else url.searchParams.set('lang', pack.id);
			history.replaceState(null, '', url);
			syncLangCoverage();
			renderVocab();
			stopHero();
			rebuildSpeaker();
			replay();
		});
	}

	// ── Webcam sign-in demo ───────────────────────────────────────────────────
	wireWebcamDemo(setStatus, {
		onPick: (word) => {
			if (spellInput) spellInput.value = word;
			stageHost.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
			spellIt();
		},
	});

	// ── The sign API, live on the same page ───────────────────────────────────
	// The console calls /api/sign for real and draws the timeline that comes
	// back; "play it on the avatar" hands the same utterance to the hero, with
	// the console's hand and speed applied, so the request and the performance
	// on screen are provably the same thing.
	initSignApiConsole({
		defaults: { hand: dominant === 'Left' ? 'left' : 'right', speed: rate },
		sign: async ({ text, hand, speed }) => {
			if (signingState === 'loading') throw new Error('the avatar has not finished loading');
			if (!speaker) throw new Error(unavailableReason());
			stopHero();
			const wanted = hand === 'left' ? 'Left' : 'Right';
			if (wanted !== dominant || speed !== rate) {
				dominant = wanted;
				rate = speed;
				saveSignPrefs({ rate, dominant, avatar: avatar.id });
				syncPills('#sl-hand', (btn) => btn.textContent.toLowerCase().startsWith(hand));
				syncPills('#sl-speed', (btn) => btn.textContent === `${speed}×`);
				rebuildSpeaker();
			}
			// Move to the avatar before it starts, not after it finishes.
			stageHost.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
			await requestSign(text);
		},
	});

	// ── ?say= deep link ───────────────────────────────────────────────────────
	// A shareable signing link, mirroring the studio's ?spell=: /sign-language
	// ?say=hello+world signs the phrase on arrival (dictionary + spelling).
	const say = new URLSearchParams(location.search).get('say');
	if (say && normalizeWord(say)) {
		stopHero();
		if (spellInput) spellInput.value = say.slice(0, 48);
		requestSign(say);
	}

	// ── Mount the stage last ──────────────────────────────────────────────────
	// Everything above is wired before the several-MB GLB starts downloading, so
	// a visitor who types during the load gets a queued phrase rather than a
	// button with no listener on it.
	$('#sl-stage-retry')?.addEventListener('click', () => startStage());
	async function startStage() {
		if (!(await mountStage())) return;
		if (await flushPending()) return;
		if (heroActive && !reducedMotion) heroTick();
		else if (lastPhrase) replay();
		else setStatus('Type anything and watch the avatar sign it.');
	}
	await startStage();
}

/**
 * The webcam demo: fingerspelling, and word signs when the deployed worker
 * carries the word model. The mode switch only appears when the proxy serves
 * the signs schema, so it never offers a model that is not there.
 * @param {(msg: string) => void} setStatus
 * @param {{ onPick?: (word: string) => void }} [opts] `onPick` signs a chosen
 *   guess back on the avatar.
 */
function wireWebcamDemo(setStatus, { onPick } = {}) {
	const btn = $('#sl-cam-btn');
	const previewWrap = $('#sl-cam-preview');
	const resultEl = $('#sl-cam-result');
	const modesEl = $('#sl-cam-modes');
	const hintEl = $('.sl-cam-hint');
	const attribEl = $('#sl-cam-attrib');
	if (!btn) return;

	const START_LABEL = btn.textContent.trim() || '🎥 Start signing';
	const HINTS = {
		fingerspelling: hintEl?.textContent.trim() ?? '',
		signs: 'Best results: good light, both hands and your face in frame. Press start, sign one word, then stop.',
	};
	const EMPTY = {
		fingerspelling: 'Fingerspell a word and we show what we read here.',
		signs: 'Sign a word, we show our best guesses here. Tap one to watch the avatar sign it back.',
	};

	let mode = 'fingerspelling';
	let input = null;
	let active = false;
	let stopping = false;
	let guesses = null;

	const setResult = (state, ...nodes) => {
		resultEl.dataset.state = state;
		resultEl.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
		resultEl.replaceChildren(...nodes);
	};
	const para = (text) => Object.assign(document.createElement('p'), { className: 'sl-cam-msg', textContent: text });
	const showEmpty = () => setResult('empty', para(EMPTY[mode]));
	const showLoading = () =>
		setResult('loading', ...[0, 1, 2].map(() => Object.assign(document.createElement('span'), { className: 'sl-cam-skel' })));
	const showError = (message, { retry = false } = {}) => {
		const nodes = [para(message)];
		if (retry) {
			const again = Object.assign(document.createElement('button'), {
				type: 'button',
				className: 'sl-btn sl-btn-quiet sl-cam-retry',
				textContent: 'Try again',
			});
			again.addEventListener('click', () => btn.click());
			nodes.push(again);
		}
		setResult('low', ...nodes);
	};

	const renderGuesses = (list, confidence) => {
		const unsure = guesses.isLowConfidence(confidence);
		const ol = document.createElement('ol');
		ol.className = 'sl-guesses';
		ol.setAttribute('aria-label', 'Best guesses');
		for (const g of list) {
			const li = document.createElement('li');
			const b = document.createElement('button');
			b.type = 'button';
			b.className = 'sl-guess';
			b.setAttribute('aria-label', `${g.label}, ${g.percent} percent. Sign it back.`);
			const word = Object.assign(document.createElement('span'), { className: 'sl-guess-word', textContent: g.label });
			const pct = Object.assign(document.createElement('span'), { className: 'sl-guess-pct', textContent: `${g.percent}%` });
			const bar = Object.assign(document.createElement('span'), { className: 'sl-guess-bar' });
			const fill = document.createElement('span');
			fill.style.width = `${Math.max(2, g.percent)}%`;
			bar.appendChild(fill);
			b.append(word, pct, bar);
			b.addEventListener('click', () => onPick?.(g.text));
			li.appendChild(b);
			ol.appendChild(li);
		}
		const nodes = [];
		if (unsure) nodes.push(para('Not sure about this one. Try again with your hands fully in frame, or pick the right word below.'));
		nodes.push(ol);
		if (onPick) nodes.push(Object.assign(document.createElement('p'), { className: 'sl-guess-tip', textContent: 'Tap a guess to watch the avatar sign it back.' }));
		setResult(unsure ? 'low' : 'ok', ...nodes);
	};

	const resetButton = () => {
		active = false;
		stopping = false;
		btn.disabled = false;
		btn.textContent = START_LABEL;
		btn.classList.remove('is-live');
		previewWrap.classList.remove('is-loading');
		previewWrap.hidden = true;
		previewWrap.replaceChildren();
		syncModes();
	};

	const syncModes = () => {
		if (!modesEl) return;
		for (const b of modesEl.querySelectorAll('[role="radio"]')) {
			const on = b.dataset.mode === mode;
			b.setAttribute('aria-checked', String(on));
			b.tabIndex = on ? 0 : -1;
			b.disabled = active || stopping;
		}
		if (hintEl) hintEl.textContent = HINTS[mode];
		if (attribEl) attribEl.hidden = mode !== 'signs';
	};

	const selectMode = (next) => {
		if (next === mode || active || stopping) return;
		mode = next;
		input?.setMode(mode);
		syncModes();
		showEmpty();
	};

	// Read what was captured: the user pressed stop, or the capture cap did.
	const finish = async () => {
		if (stopping) return;
		stopping = true;
		btn.disabled = true;
		btn.textContent = 'Reading…';
		syncModes();
		previewWrap.hidden = true;
		showLoading();
		try {
			const out = await input.stop();
			if (out.mode === 'signs') {
				const list = guesses.topGuesses(out.signs, 3);
				if (list.length) renderGuesses(list, out.confidence);
				else showError('No sign read. Try again with both hands and your face in frame.', { retry: true });
			} else if (out.text) {
				setResult(out.confidence != null && out.confidence < 0.4 ? 'low' : 'ok', para(out.text));
			} else {
				showError('No fingerspelling read: try again, a little slower.', { retry: true });
			}
		} catch (e) {
			const { kind, message } = guesses.describeCaptureError(e);
			showError(message, { retry: kind !== 'offline' });
		}
		resetButton();
	};

	btn.addEventListener('click', async () => {
		if (stopping) return;
		if (active) return finish();
		btn.disabled = true;
		previewWrap.replaceChildren();
		previewWrap.classList.add('is-loading');
		previewWrap.hidden = false;
		showLoading();
		try {
			if (!input) {
				const [{ SignInput }, g] = await Promise.all([import('./sign-input.js'), loadGuesses()]);
				input = new SignInput({
					mode,
					onState: (s, d) => {
						if (s === 'loading') setStatus('Loading the hand tracker…');
						else if (s === 'capturing') setStatus(`Reading your signing… ${d?.frames ?? 0} frames`);
						else if (s === 'transcribing') {
							setStatus(mode === 'signs' ? 'Recognizing the sign…' : 'Transcribing…');
							// The capture cap stopped it: collect the result the same way.
							if (active && !stopping) finish();
						} else setStatus('');
					},
				});
				guesses = g;
			}
			await input.start();
			const v = input.videoElement;
			v.className = 'sl-cam-video';
			previewWrap.classList.remove('is-loading');
			previewWrap.replaceChildren(v);
			active = true;
			btn.disabled = false;
			btn.textContent = mode === 'signs' ? '⏹ Stop & guess' : '⏹ Stop & read';
			btn.classList.add('is-live');
			syncModes();
			showEmpty();
		} catch (e) {
			input?.cancel();
			resetButton();
			const g = guesses ?? (await loadGuesses());
			const { kind, message } = g.describeCaptureError(e);
			showError(message, { retry: kind !== 'offline' });
		}
	});

	if (attribEl) {
		loadGuesses().then((g) => {
			const credit = document.createElement('a');
			credit.href = g.SIGN_ATTRIBUTION_URL;
			credit.target = '_blank';
			credit.rel = 'noopener';
			credit.textContent = 'PopSign ASL v1.0';
			const licence = document.createElement('a');
			licence.href = g.SIGN_LICENCE_URL;
			licence.target = '_blank';
			licence.rel = 'noopener';
			licence.textContent = 'CC BY 4.0';
			attribEl.replaceChildren(
				'Word signs: model trained by three.ws on ',
				credit,
				' (Starner et al., Georgia Tech, RIT and DPAN), ',
				licence,
				'.',
			);
		});
	}

	if (modesEl) {
		modesEl.addEventListener('click', (e) => {
			const b = e.target.closest('[role="radio"]');
			if (b) selectMode(b.dataset.mode);
		});
		// Radio-group keyboard model: arrows move and select.
		modesEl.addEventListener('keydown', (e) => {
			if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
			e.preventDefault();
			const radios = [...modesEl.querySelectorAll('[role="radio"]')];
			const i = radios.findIndex((r) => r.dataset.mode === mode);
			const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
			const next = radios[(i + step + radios.length) % radios.length];
			selectMode(next.dataset.mode);
			next.focus();
		});
		loadGuesses()
			.then((g) => g.probeSignsMode())
			.then((live) => {
				modesEl.hidden = !live;
			});
	}

	syncModes();
	showEmpty();
}

let _guesses = null;
/** src/sign-guesses.js, loaded once and only when the webcam demo needs it. */
function loadGuesses() {
	_guesses ??= import('./sign-guesses.js');
	return _guesses;
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', boot);
} else {
	boot();
}
