// /motion: Motion Studio. A sentence in, a real animation out.
//
// The page asks /api/motion (api/motion.js) for a clip, shows the Motion Score
// that produced it beat by beat, and plays the clip on a real avatar. Editing
// the score or flipping an export option recompiles through the same endpoint
// (POST), so what plays is always what the server's compiler made. Nothing here
// invents a motion: every state on screen is either a request in flight, an
// error the API described, or a response.
//
// The 3D half lives in src/motion-stage.js and is loaded on the first request,
// in parallel with it. If WebGL is unavailable the score, the editor and the
// exports still work, and the stage says why it cannot draw.

import { checkMotionPrompt } from './motion-prompt-check.js';

const ENDPOINT = '/api/motion';
/** The handler's own budget is 60 s (maxDuration); give the network a little over it. */
const REQUEST_TIMEOUT_MS = 75_000;
/** Failures worth offering "Try again" for: the same request can succeed later. */
const RETRYABLE = new Set([0, 408, 429, 502, 503, 504]);
const POSE_HANDOFF_KEY = 'pose:pendingDoc';

const EXAMPLES = [
	'wave hello twice, excitedly',
	'bow deeply',
	'sit down heavily',
	'jump for joy',
	'think it over',
	'clap three times',
];

const RIGS = [
	{ id: 'default', name: 'Standard', url: '/avatars/default.glb' },
	{ id: 'michelle', name: 'Michelle', url: '/avatars/michelle.glb' },
	{ id: 'mannequin', name: 'Mannequin', url: '/avatars/mannequin.glb' },
	{ id: 'realistic-female', name: 'Realistic', url: '/avatars/realistic-female.glb' },
];

/** An API failure carrying what the page needs to explain it and offer a way out. */
export class MotionError extends Error {
	/**
	 * @param {{ status: number, code: string, message: string, retryAfter?: number|null, actions?: string[] }} info
	 */
	constructor({ status, code, message, retryAfter = null, actions = [] }) {
		super(message);
		this.name = 'MotionError';
		this.status = status;
		this.code = code;
		this.retryAfter = retryAfter;
		this.actions = actions;
		this.retryable = RETRYABLE.has(status);
	}
}

/**
 * The headline for an error, chosen from what the API said it was.
 * @param {MotionError} err
 */
export function failureTitle(err) {
	if (err.code === 'unrecognized_motion') return 'That movement is not one the built-in vocabulary knows';
	if (err.code === 'missing_prompt' || err.code === 'empty_prompt') return 'Describe a movement first';
	if (err.code === 'invalid_score') return 'The score was rejected';
	if (err.code === 'network') return 'Could not reach the motion service';
	if (err.status === 429) return 'You are going a little fast';
	if (err.status === 502 || err.status === 503 || err.status === 504) return 'The motion service is not available right now';
	return 'The motion could not be written';
}

async function readFailure(res) {
	let body = null;
	try {
		body = await res.json();
	} catch {
		body = null;
	}
	const header = Number(res.headers?.get?.('retry-after'));
	const retryAfter = Number(body?.retry_after) || (Number.isFinite(header) && header > 0 ? header : null);
	let message = typeof body?.error_description === 'string' && body.error_description ? body.error_description : '';
	if (!message) message = `The motion service answered with HTTP ${res.status} and no explanation. Try again in a moment.`;
	if (res.status === 429) message += retryAfter ? ` Try again in ${retryAfter} seconds.` : ' Try again in a moment.';
	return new MotionError({
		status: res.status,
		code: typeof body?.error === 'string' ? body.error : `http_${res.status}`,
		message,
		retryAfter,
		actions: Array.isArray(body?.actions) ? body.actions.filter((a) => typeof a === 'string') : [],
	});
}

/**
 * One call to /api/motion. GET authors a score from `prompt`; POST compiles a
 * score the caller already has.
 *
 * @param {typeof fetch} fetchImpl
 * @param {{ prompt?: string, score?: object, options: { loop: boolean, idle: boolean, rootMotion: boolean, fingers: boolean } }} job
 * @param {AbortSignal} signal
 * @returns {Promise<object>} the API's response body
 * @throws {MotionError}
 */
export async function requestMotion(fetchImpl, job, signal) {
	const { options } = job;
	let res;
	try {
		if (job.score) {
			res = await fetchImpl(ENDPOINT, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					score: job.score,
					loop: options.loop,
					idle: options.idle,
					rootMotion: options.rootMotion,
					fingers: options.fingers,
				}),
				signal,
			});
		} else {
			const q = new URLSearchParams({
				prompt: job.prompt,
				lane: 'auto',
				loop: options.loop ? '1' : '0',
				idle: options.idle ? '1' : '0',
				rootmotion: options.rootMotion ? '1' : '0',
				fingers: options.fingers ? '1' : '0',
			});
			res = await fetchImpl(`${ENDPOINT}?${q}`, { signal });
		}
	} catch (err) {
		if (err?.name === 'AbortError') throw err;
		throw new MotionError({
			status: 0,
			code: 'network',
			message: 'The request never reached the server. Check your connection, then try again.',
		});
	}
	if (!res.ok) throw await readFailure(res);
	let body;
	try {
		body = await res.json();
	} catch {
		body = null;
	}
	if (!body || !Array.isArray(body.clip?.tracks) || !Array.isArray(body.score?.beats)) {
		throw new MotionError({
			status: 502,
			code: 'bad_response',
			message: `The motion service answered HTTP ${res.status} with something that was not an animation. Try again in a moment.`,
		});
	}
	return body;
}

const seconds = (n) => `${Number(n).toFixed(2)}`;

function slug(text) {
	return (
		String(text || 'motion')
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '')
			.slice(0, 48) || 'motion'
	);
}

/** Index of the beat the body has reached at `time`, or -1 before the first one lands. */
export function beatIndexAt(beats, time) {
	let found = -1;
	for (let i = 0; i < beats.length; i++) {
		if (beats[i].at <= time + 1e-6) found = i;
		else break;
	}
	return found;
}

/**
 * Wire the page. Exported (with injectable fetch and stage loader) so the
 * behaviour is testable without a GPU.
 *
 * @param {{
 *   document?: Document,
 *   window?: Window,
 *   fetch?: typeof fetch,
 *   loadStage?: () => Promise<typeof import('./motion-stage.js').createMotionStage>,
 * }} [deps]
 */
export function mountMotionStudio(deps = {}) {
	const doc = deps.document ?? document;
	const win = deps.window ?? window;
	const fetchImpl = deps.fetch ?? ((...args) => win.fetch(...args));
	const loadStage = deps.loadStage ?? (() => import('./motion-stage.js').then((m) => m.createMotionStage));
	const $ = (id) => doc.getElementById(id);

	const els = {
		form: $('mo-form'),
		prompt: $('mo-prompt'),
		go: $('mo-go'),
		examples: $('mo-examples'),
		stage: $('mo-stage'),
		empty: $('mo-empty'),
		status: $('mo-status'),
		play: $('mo-play'),
		loop: $('mo-loop'),
		scrub: $('mo-scrub'),
		marks: $('mo-beat-marks'),
		time: $('mo-time'),
		speed: $('mo-speed'),
		speedValue: $('mo-speed-value'),
		rigs: $('mo-rigs'),
		exportSub: $('mo-export-sub'),
		optLoop: $('mo-opt-loop'),
		optIdle: $('mo-opt-idle'),
		optRoot: $('mo-opt-root'),
		optFingers: $('mo-opt-fingers'),
		dlClip: $('mo-dl-clip'),
		dlScore: $('mo-dl-score'),
		copyLink: $('mo-copy-link'),
		openStudio: $('mo-open-studio'),
		scoreSub: $('mo-score-sub'),
		source: $('mo-source'),
		lane: $('mo-lane'),
		sourceNote: $('mo-source-note'),
		beats: $('mo-beats'),
		beatsEmpty: $('mo-beats-empty'),
		warnings: $('mo-warnings'),
		editor: $('mo-score-json'),
		recompile: $('mo-recompile'),
		revert: $('mo-revert'),
		editError: $('mo-edit-error'),
	};
	for (const [name, node] of Object.entries(els)) {
		if (!node) throw new Error(`Motion Studio: the page is missing #${name}`);
	}

	// These carry text this module writes; the translator must not overwrite it.
	for (const node of [els.time, els.speedValue, els.exportSub, els.scoreSub, els.lane]) {
		node.removeAttribute('data-i18n');
	}

	const state = {
		prompt: '',
		authored: null,
		current: null,
		currentText: '',
		edited: false,
		busy: false,
		abort: null,
		retry: null,
		stage: null,
		stageLoad: null,
		stageRigUrl: '',
		rig: RIGS[0],
		bindToken: 0,
		beatIndex: -2,
	};

	// ---- elements the page does not declare but its states need ---------------

	const note = doc.createElement('div');
	note.className = 'mo-stage-empty';
	note.id = 'mo-note';
	note.hidden = true;
	note.setAttribute('role', 'status');
	const noteGlyph = doc.createElement('div');
	noteGlyph.className = 'mo-skeleton';
	noteGlyph.setAttribute('aria-hidden', 'true');
	noteGlyph.textContent = '◍';
	const noteTitle = doc.createElement('strong');
	const noteText = doc.createElement('span');
	const noteRetry = doc.createElement('button');
	noteRetry.type = 'button';
	noteRetry.className = 'mo-btn';
	noteRetry.textContent = 'Try again';
	noteRetry.hidden = true;
	note.append(noteGlyph, noteTitle, noteText, noteRetry);
	els.empty.after(note);

	const errorBox = doc.createElement('div');
	errorBox.className = 'mo-error';
	errorBox.id = 'mo-error';
	errorBox.hidden = true;
	errorBox.setAttribute('role', 'alert');
	els.form.append(errorBox);

	// ---- small view helpers ---------------------------------------------------

	const setStatus = (text) => {
		els.status.textContent = text || '';
	};

	function showNote({ busy = false, title, text = '', retry = null }) {
		els.empty.hidden = true;
		note.hidden = false;
		noteGlyph.dataset.busy = busy ? 'true' : 'false';
		note.setAttribute('aria-busy', busy ? 'true' : 'false');
		noteTitle.textContent = title;
		noteText.textContent = text;
		noteRetry.hidden = !retry;
		noteRetry.onclick = retry;
	}
	function hideNote() {
		note.hidden = true;
		els.empty.hidden = !!state.current;
	}

	function setBusy(on) {
		state.busy = on;
		els.go.disabled = on;
		els.form.setAttribute('aria-busy', on ? 'true' : 'false');
		for (const pill of doc.querySelectorAll('#mo-examples .mo-pill, #mo-error .mo-pill')) pill.disabled = on;
		if (on) {
			els.beats.replaceChildren(
				...[0, 1, 2, 3].map(() => {
					const row = doc.createElement('div');
					row.className = 'mo-beat-skel';
					row.setAttribute('aria-hidden', 'true');
					return row;
				}),
			);
			els.beatsEmpty.hidden = true;
		}
	}

	function clearError() {
		errorBox.hidden = true;
		errorBox.replaceChildren();
	}

	function showError(err, retry) {
		const title = doc.createElement('strong');
		title.textContent = failureTitle(err);
		const message = doc.createElement('div');
		message.textContent = err.message;
		errorBox.replaceChildren(title, message);
		const row = doc.createElement('div');
		row.className = 'mo-actions';
		if (err.retryable && retry) {
			const again = doc.createElement('button');
			again.type = 'button';
			again.className = 'mo-btn mo-btn-primary';
			again.textContent = 'Try again';
			again.addEventListener('click', retry);
			row.append(again);
		}
		if (err.actions?.length) {
			const label = doc.createElement('div');
			label.textContent = 'These it can do on its own:';
			label.style.marginTop = '10px';
			errorBox.append(label);
			for (const action of err.actions) row.append(promptPill(action));
		}
		if (row.childNodes.length) errorBox.append(row);
		errorBox.hidden = false;
		setStatus(title.textContent);
	}

	function promptPill(text) {
		const pill = doc.createElement('button');
		pill.type = 'button';
		pill.className = 'mo-pill';
		pill.textContent = text;
		pill.setAttribute('aria-pressed', 'false');
		pill.addEventListener('click', () => {
			els.prompt.value = text;
			animate(text);
		});
		return pill;
	}

	function markPressedExample() {
		for (const pill of els.examples.querySelectorAll('.mo-pill')) {
			pill.setAttribute('aria-pressed', pill.textContent === state.prompt ? 'true' : 'false');
		}
	}

	function currentOptions() {
		return {
			loop: els.optLoop.checked,
			idle: els.optIdle.checked,
			rootMotion: els.optRoot.checked,
			fingers: els.optFingers.checked,
		};
	}

	function applyOptions(o) {
		els.optLoop.checked = o.loop;
		els.optIdle.checked = o.idle;
		els.optRoot.checked = o.rootMotion;
		els.optFingers.checked = o.fingers;
	}

	// ---- requests -------------------------------------------------------------

	/** Run a request with a deadline; a newer request cancels an older one. */
	async function run(job) {
		state.abort?.abort();
		const controller = new AbortController();
		state.abort = controller;
		const timer = win.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
		try {
			return await requestMotion(fetchImpl, job, controller.signal);
		} catch (err) {
			if (err?.name === 'AbortError') {
				if (state.abort !== controller) throw err;
				throw new MotionError({
					status: 408,
					code: 'timeout',
					message: 'The motion took too long to write. The language model lane can be slow under load, so try again.',
				});
			}
			throw err;
		} finally {
			win.clearTimeout(timer);
			if (state.abort === controller) state.abort = null;
		}
	}

	async function animate(rawPrompt) {
		const check = checkMotionPrompt(rawPrompt);
		clearError();
		if (!check.ok) {
			showError(
				new MotionError({ status: 400, code: 'missing_prompt', message: check.message }),
				null,
			);
			els.prompt.focus();
			return;
		}
		state.prompt = check.prompt;
		els.prompt.value = check.prompt;
		markPressedExample();
		setBusy(true);
		setStatus('Writing the score…');
		if (!state.current) showNote({ busy: true, title: 'Writing the score', text: 'Known movements answer instantly. Anything else is written by a language model first.' });
		const stageReady = ensureStage().catch((err) => err);

		let body;
		try {
			body = await run({ prompt: check.prompt, options: currentOptions() });
		} catch (err) {
			if (err?.name === 'AbortError') return;
			setBusy(false);
			if (state.current) renderScore(state.current);
			else {
				hideNote();
				els.empty.hidden = false;
				els.beats.replaceChildren();
				els.beatsEmpty.hidden = false;
			}
			showError(err, () => animate(check.prompt));
			return;
		}

		state.authored = { body, prompt: check.prompt, options: currentOptions() };
		state.edited = false;
		setBusy(false);
		present(body);
		syncUrl();
		if (check.note) setStatus(check.note);
		await playOnStage(await stageReady);
	}

	async function recompile(score, { markEdited }) {
		els.editError.replaceChildren();
		setBusy(true);
		setStatus('Compiling…');
		let body;
		try {
			body = await run({ score, options: currentOptions() });
		} catch (err) {
			if (err?.name === 'AbortError') return;
			setBusy(false);
			renderScore(state.current);
			showEditError(err, () => recompile(score, { markEdited }));
			return;
		}
		setBusy(false);
		if (markEdited) state.edited = true;
		// A recompile through POST knows nothing about how the score was first
		// written; keep that provenance unless the person changed the score.
		else if (state.current) Object.assign(body, { source: state.current.source, prompt: state.current.prompt });
		present(body);
		await playOnStage(await ensureStage().catch((err) => err));
	}

	function showEditError(err, retry) {
		const box = doc.createElement('div');
		box.className = 'mo-error';
		box.setAttribute('role', 'alert');
		const title = doc.createElement('strong');
		title.textContent = failureTitle(err);
		const message = doc.createElement('div');
		message.textContent = err.message;
		box.append(title, message);
		if (err.retryable) {
			const row = doc.createElement('div');
			row.className = 'mo-actions';
			const again = doc.createElement('button');
			again.type = 'button';
			again.className = 'mo-btn mo-btn-primary';
			again.textContent = 'Try again';
			again.addEventListener('click', retry);
			row.append(again);
			box.append(row);
		}
		els.editError.replaceChildren(box);
		setStatus(title.textContent);
	}

	// ---- the score, the editor, the export panel ------------------------------

	function present(body) {
		state.current = body;
		state.currentText = JSON.stringify(body.score, null, 2);
		els.editor.value = state.currentText;
		renderScore(body);
	}

	function renderScore(body) {
		const beats = body.score.beats;
		els.scoreSub.textContent = `${beats.length} ${beats.length === 1 ? 'beat' : 'beats'} · ${seconds(body.duration)}s`;
		els.exportSub.textContent = `${seconds(body.duration)}s · ${body.tracks} tracks`;
		els.beatsEmpty.hidden = true;

		const rows = beats.map((beat, i) => {
			const wrap = doc.createElement('div');
			wrap.setAttribute('role', 'listitem');
			const button = doc.createElement('button');
			button.type = 'button';
			button.className = 'mo-beat';
			button.dataset.index = String(i);
			const t = doc.createElement('span');
			t.className = 'mo-beat-t';
			t.textContent = `${seconds(beat.at)}s`;
			const label = doc.createElement('span');
			label.className = 'mo-beat-label';
			label.textContent = beat.label || `beat ${i + 1}`;
			const meta = doc.createElement('span');
			meta.className = 'mo-beat-meta';
			meta.textContent = [beat.posture, `${seconds((beat.in || 0) + (beat.hold || 0))}s`].filter(Boolean).join(' · ');
			button.append(t, label, meta);
			button.addEventListener('click', () => seekTo(beat.at));
			wrap.append(button);
			return wrap;
		});
		els.beats.replaceChildren(...rows);

		els.marks.replaceChildren(
			...beats.map((beat) => {
				const mark = doc.createElement('span');
				mark.className = 'mo-beat-mark';
				mark.style.left = `${Math.min(100, (beat.at / body.duration) * 100)}%`;
				return mark;
			}),
		);
		state.beatIndex = -2;
		highlightBeat(0);

		const lane = state.edited ? 'edited' : body.source?.lane === 'model' ? 'model' : body.source?.lane === 'direct' ? 'edited' : 'composer';
		els.lane.dataset.lane = lane;
		els.lane.textContent = lane;
		els.sourceNote.textContent = describeSource(body, lane);
		els.source.hidden = false;

		els.warnings.replaceChildren(
			...(body.warnings || []).map((w) => {
				const p = doc.createElement('p');
				p.className = 'mo-warn';
				p.textContent = w;
				return p;
			}),
		);

		els.dlClip.disabled = false;
		els.dlScore.disabled = false;
		els.copyLink.disabled = state.edited || !state.authored;
		els.copyLink.title = els.copyLink.disabled && state.edited ? 'An edited score has no link. Download the score to share it.' : '';
		els.openStudio.hidden = false;
		els.optLoop.checked = !!body.score.loop;
		syncEditorButtons();
	}

	function describeSource(body, lane) {
		const src = body.source || {};
		let text;
		if (lane === 'edited') text = `${body.summary}. Compiled from your edits.`;
		else if (lane === 'model') text = `Written by ${src.model || src.provider || 'a language model'}. ${body.summary}.`;
		else text = src.matched ? `Recognized "${src.matched}". The same sentence always gives the same clip.` : `${body.summary}.`;
		if (src.note && lane !== 'edited') text += ` ${src.note}`;
		return text;
	}

	function syncEditorButtons() {
		const has = !!state.current;
		const dirty = has && els.editor.value !== state.currentText;
		els.editor.disabled = !has;
		els.recompile.disabled = !dirty || state.busy;
		els.revert.disabled = !has || (!dirty && !state.edited) || state.busy;
	}

	function highlightBeat(time) {
		const beats = state.current?.score.beats;
		if (!beats) return;
		const index = beatIndexAt(beats, time);
		if (index === state.beatIndex) return;
		state.beatIndex = index;
		els.beats.querySelectorAll('.mo-beat').forEach((node, i) => {
			if (i === index) node.setAttribute('aria-current', 'true');
			else node.removeAttribute('aria-current');
		});
		els.marks.querySelectorAll('.mo-beat-mark').forEach((node, i) => {
			node.dataset.active = i === index ? 'true' : 'false';
		});
	}

	function parseEditor() {
		try {
			return { score: JSON.parse(els.editor.value) };
		} catch (err) {
			return { error: err.message };
		}
	}

	function submitEditor() {
		if (!state.current || els.recompile.disabled) return;
		const parsed = parseEditor();
		if (parsed.error) {
			showEditError(
				new MotionError({ status: 400, code: 'invalid_score', message: `That is not valid JSON: ${parsed.error}` }),
				null,
			);
			return;
		}
		recompile(parsed.score, { markEdited: true });
	}

	function revert() {
		if (!state.authored) return;
		els.editError.replaceChildren();
		state.edited = false;
		applyOptions(state.authored.options);
		present(state.authored.body);
		playOnStage(state.stage);
	}

	// ---- the stage ------------------------------------------------------------

	function ensureStage() {
		if (state.stageLoad) return state.stageLoad;
		state.stageLoad = (async () => {
			const createStage = await loadStage();
			const stage = await createStage(els.stage, {
				onTick: (t) => paintTransport(t),
				onEnd: () => setPlaying(false),
			});
			state.stage = stage;
			stage.setLoop(els.loop.getAttribute('aria-pressed') === 'true');
			stage.setSpeed(Number(els.speed.value) / 100);
			return stage;
		})().catch((err) => {
			state.stageLoad = null;
			throw err;
		});
		return state.stageLoad;
	}

	async function bindRig(stage) {
		if (state.stageRigUrl === state.rig.url) return;
		setStatus(`Loading ${state.rig.name}…`);
		await stage.setRig(state.rig.url);
		state.stageRigUrl = state.rig.url;
	}

	/** Put the current clip on the stage and play it. `stageOrError` is what ensureStage settled to. */
	async function playOnStage(stageOrError) {
		const token = ++state.bindToken;
		const body = state.current;
		if (!body) return;
		const failure = (err) => {
			if (token !== state.bindToken) return;
			setTransportEnabled(false);
			showNote({
				title: 'The 3D preview could not start',
				text: `${err.message || err} The score and exports on this page still work.`,
				retry: () => {
					state.stageLoad = null;
					playOnStage(ensureStage().catch((e) => e));
				},
			});
			setStatus('The 3D preview could not start.');
		};
		if (!stageOrError || stageOrError instanceof Error) return failure(stageOrError || new Error('WebGL is not available in this browser.'));
		try {
			await bindRig(stageOrError);
			if (token !== state.bindToken) return;
			const bound = stageOrError.setClip(body.clip);
			if (token !== state.bindToken) return;
			hideNote();
			setTransportEnabled(true);
			setPlaying(stageOrError.play(true));
			paintTransport({ time: 0, duration: bound.duration, playing: true });
			setStatus(body.summary || '');
		} catch (err) {
			failure(err);
		}
	}

	function setTransportEnabled(on) {
		for (const node of [els.play, els.loop, els.scrub, els.speed]) node.disabled = !on;
	}

	function setPlaying(playing) {
		els.play.textContent = playing ? '⏸' : '▶';
		els.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
		els.play.setAttribute('aria-pressed', playing ? 'true' : 'false');
	}

	let lastPainted = '';
	function paintTransport({ time, duration, playing }) {
		const text = `${seconds(time)} / ${seconds(duration)}s`;
		if (text === lastPainted) return;
		lastPainted = text;
		els.time.textContent = text;
		els.scrub.value = String(duration > 0 ? Math.round((time / duration) * 1000) : 0);
		els.scrub.setAttribute('aria-valuetext', text);
		highlightBeat(time);
		if (playing === false) setPlaying(false);
	}

	function seekTo(time) {
		if (!state.stage || els.scrub.disabled) return;
		state.stage.seek(time);
		setPlaying(false);
	}

	// ---- events ---------------------------------------------------------------

	els.form.addEventListener('submit', (ev) => {
		ev.preventDefault();
		animate(els.prompt.value);
	});

	for (const text of EXAMPLES) els.examples.append(promptPill(text));

	for (const rig of RIGS) {
		const pill = doc.createElement('button');
		pill.type = 'button';
		pill.className = 'mo-pill';
		pill.textContent = rig.name;
		pill.dataset.rig = rig.id;
		pill.setAttribute('aria-pressed', rig.id === state.rig.id ? 'true' : 'false');
		pill.addEventListener('click', async () => {
			if (state.rig.id === rig.id) return;
			state.rig = rig;
			for (const other of els.rigs.querySelectorAll('.mo-pill')) {
				other.setAttribute('aria-pressed', other === pill ? 'true' : 'false');
			}
			syncUrl();
			if (state.current) await playOnStage(await ensureStage().catch((err) => err));
		});
		els.rigs.append(pill);
	}

	els.play.addEventListener('click', () => {
		if (!state.stage) return;
		setPlaying(state.stage.play(!state.stage.state().playing));
	});
	els.loop.addEventListener('click', () => {
		const on = els.loop.getAttribute('aria-pressed') !== 'true';
		els.loop.setAttribute('aria-pressed', on ? 'true' : 'false');
		state.stage?.setLoop(on);
	});
	els.scrub.addEventListener('input', () => {
		const duration = state.stage?.state().duration || 0;
		seekTo((Number(els.scrub.value) / 1000) * duration);
	});
	els.speed.addEventListener('input', () => {
		const factor = Number(els.speed.value) / 100;
		els.speedValue.textContent = `${factor.toFixed(2)}x`;
		state.stage?.setSpeed(factor);
	});

	for (const box of [els.optLoop, els.optIdle, els.optRoot, els.optFingers]) {
		box.addEventListener('change', () => {
			if (!state.current) return;
			const score = { ...state.current.score, loop: els.optLoop.checked };
			recompile(score, { markEdited: state.edited });
		});
	}

	els.editor.addEventListener('input', () => {
		els.editError.replaceChildren();
		syncEditorButtons();
	});
	els.editor.addEventListener('keydown', (ev) => {
		if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
			ev.preventDefault();
			submitEditor();
		}
	});
	els.recompile.addEventListener('click', submitEditor);
	els.revert.addEventListener('click', revert);

	function download(name, data) {
		const url = win.URL.createObjectURL(new win.Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
		const a = doc.createElement('a');
		a.href = url;
		a.download = name;
		doc.body.append(a);
		a.click();
		a.remove();
		win.setTimeout(() => win.URL.revokeObjectURL(url), 4000);
	}
	els.dlClip.addEventListener('click', () => {
		if (state.current) download(`${slug(state.current.score.name)}.clip.json`, state.current.clip);
	});
	els.dlScore.addEventListener('click', () => {
		if (state.current) download(`${slug(state.current.score.name)}.score.json`, state.current.score);
	});

	els.copyLink.addEventListener('click', async () => {
		const link = win.location.href;
		try {
			await win.navigator.clipboard.writeText(link);
			setStatus('Link copied. It opens this motion and plays it.');
		} catch {
			setStatus(`Copy this link: ${link}`);
		}
	});

	// Hand the clip to the Animation Studio through the same pending-document slot
	// its sign-in round trip uses, then open it.
	els.openStudio.addEventListener('click', async (ev) => {
		if (!state.current || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
		ev.preventDefault();
		try {
			const { reconstructDocFromClip } = await import('./pose-library.js');
			const doc2 = reconstructDocFromClip(state.current.clip, { name: state.current.score.name, loop: !!state.current.score.loop });
			if (doc2) win.sessionStorage.setItem(POSE_HANDOFF_KEY, JSON.stringify({ doc: doc2, source: 'motion-studio' }));
		} catch {
			setStatus('The Animation Studio will open empty. Download the clip JSON to keep this motion.');
		}
		win.location.assign(els.openStudio.getAttribute('href'));
	});

	doc.addEventListener('keydown', (ev) => {
		if (ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey) return;
		const target = ev.target;
		const typing = target instanceof win.HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName));
		if (ev.key === '/' && !typing) {
			ev.preventDefault();
			els.prompt.focus();
			els.prompt.select();
		} else if (ev.key === ' ' && !typing && !els.play.disabled) {
			ev.preventDefault();
			els.play.click();
		}
	});

	function syncUrl() {
		try {
			const url = new win.URL(win.location.href);
			url.searchParams.set('prompt', state.prompt);
			if (state.rig.id === RIGS[0].id) url.searchParams.delete('rig');
			else url.searchParams.set('rig', state.rig.id);
			win.history.replaceState(null, '', url);
		} catch {
			// A sandboxed frame without history access just has no shareable address bar.
		}
	}

	// ---- boot -----------------------------------------------------------------

	setTransportEnabled(false);
	const params = new win.URLSearchParams(win.location.search);
	const rigParam = RIGS.find((r) => r.id === params.get('rig'));
	if (rigParam) {
		state.rig = rigParam;
		for (const pill of els.rigs.querySelectorAll('.mo-pill')) {
			pill.setAttribute('aria-pressed', pill.dataset.rig === rigParam.id ? 'true' : 'false');
		}
	}
	const linked = (params.get('prompt') || '').trim();
	if (linked) {
		els.prompt.value = linked;
		animate(linked);
	}

	return { state, animate, recompile, els };
}

if (typeof document !== 'undefined' && document.getElementById('mo-form')) mountMotionStudio();
