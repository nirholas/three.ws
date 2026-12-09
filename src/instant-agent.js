/**
 * /instant: one sentence to a live 3D agent.
 *
 * The page is a thin driver over three real services and writes nothing of its
 * own. POST /api/instant-agent writes the character and casts a body and a
 * signature move; the stage (instant-agent-stage.js) loads that body and plays
 * the move through the shared clip library; POST /api/chat answers as the
 * character. Nothing is saved until the visitor presses "Keep this agent",
 * which runs the same authenticated creation path /start uses: upload the body
 * to the account, POST /api/agents, then store the written personality on it.
 *
 * Every string that came from the model reaches the DOM through textContent,
 * never innerHTML.
 */

import { readJson } from './shared/api-json.js';

const IDEA_MIN = 8;
const IDEA_MAX = 400;
const REQUEST_TIMEOUT_MS = 75_000;
const DRAFT_KEY = 'tws.instant.draft.v1';
const DRAFT_TTL_MS = 2 * 60 * 60 * 1000;
const RETURN_PATH = '/instant?keep=1';
const RETRYABLE_STATUS = new Set([429, 502, 503]);
const CHAT_HISTORY_LIMIT = 12;

export const EXAMPLES = Object.freeze([
	'A cheerful lighthouse keeper who loves storms and tells sea stories',
	'A patient tutor that explains high school physics with everyday examples',
	'A dry-witted robot concierge for a boutique hotel',
	'A calm trail guide who knows every mountain route in the Alps',
	'A bold stand-up comic who only tells jokes about airports',
]);

// ── Pure helpers (exported for tests) ───────────────────────────────────────

/** Whether the brief is long enough for the API to accept. */
export function ideaReady(value) {
	return String(value ?? '').trim().length >= IDEA_MIN;
}

/**
 * The error panel's content for any failure of the generate request.
 * `body` is always the server's own sentence when there was one; a raw error
 * code is never shown.
 *
 * @param {any} err
 * @returns {{ title: string, body: string, retry: boolean }}
 */
export function errorView(err) {
	const status = typeof err?.status === 'number' ? err.status : 0;
	const code = typeof err?.code === 'string' ? err.code : '';
	if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
		return {
			title: 'That took too long',
			body: 'The character did not finish writing in time. Try again, the next attempt is usually faster.',
			retry: true,
		};
	}
	if (!status) {
		return {
			title: 'Could not reach three.ws',
			body: 'Check your connection and try again.',
			retry: true,
		};
	}
	const body = String(err?.message || 'Something went wrong while writing your agent. Try again.');
	let title = 'Something went wrong';
	if (status === 429) title = 'Slow down a moment';
	else if (status === 503 && code === 'llm_unavailable') title = 'Agent writing is resting';
	else if (status === 503) title = 'Temporarily unavailable';
	else if (status === 502) title = 'That one did not come together';
	else if (status === 400) title = 'Add a little more detail';
	return { title, body, retry: RETRYABLE_STATUS.has(status) };
}

/**
 * Split an SSE buffer into its complete JSON events and the unread remainder.
 * A frame that is not JSON carries no event (keep-alives, comments), so it is
 * skipped rather than treated as a failure.
 *
 * @param {string} buffer
 * @returns {{ events: any[], rest: string }}
 */
export function parseSse(buffer) {
	const events = [];
	let rest = String(buffer).replace(/\r\n/g, '\n');
	let at;
	while ((at = rest.indexOf('\n\n')) !== -1) {
		const frame = rest.slice(0, at);
		rest = rest.slice(at + 2);
		const data = frame
			.split('\n')
			.filter((line) => line.startsWith('data:'))
			.map((line) => line.slice(5).replace(/^ /, ''))
			.join('\n');
		if (!data) continue;
		try {
			events.push(JSON.parse(data));
		} catch {
			continue;
		}
	}
	return { events, rest };
}

/** The system prompt the anonymous chat turn carries for this character. */
export function personaPrompt(agent) {
	return `${agent.personality}\n\nYour name is ${agent.name}. Reply in a few short sentences unless asked for more.`.slice(0, 2000);
}

export function readDraft(storage = safeStorage(), now = Date.now()) {
	try {
		const raw = storage?.getItem(DRAFT_KEY);
		if (!raw) return null;
		const draft = JSON.parse(raw);
		if (!draft || draft.v !== 1 || !draft.result?.agent || !draft.result?.body) return null;
		if (!(now - Number(draft.savedAt) < DRAFT_TTL_MS)) return null;
		return draft;
	} catch {
		return null;
	}
}

export function writeDraft(draft, storage = safeStorage(), now = Date.now()) {
	try {
		storage?.setItem(DRAFT_KEY, JSON.stringify({ ...draft, v: 1, savedAt: now }));
		return true;
	} catch {
		return false;
	}
}

export function clearDraft(storage = safeStorage()) {
	try {
		storage?.removeItem(DRAFT_KEY);
	} catch {
		/* storage unavailable: nothing was stored */
	}
}

function safeStorage() {
	try {
		return window.localStorage;
	} catch {
		return null;
	}
}

// ── Network ─────────────────────────────────────────────────────────────────

function withTimeout(signal) {
	if (typeof AbortSignal?.timeout !== 'function') return signal;
	const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
	return typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, deadline]) : signal;
}

/**
 * Ask the API to write and cast the agent.
 * @param {string} idea
 * @param {AbortSignal} signal
 */
export async function requestAgent(idea, signal) {
	const res = await fetch('/api/instant-agent', {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json' },
		body: JSON.stringify({ idea }),
		signal: withTimeout(signal),
	});
	const data = await readJson(res);
	if (!data?.agent?.name || !data?.body?.glb || !data?.move?.clip) {
		throw Object.assign(new Error('The server returned an incomplete character. Try again.'), {
			status: 502,
			code: 'incomplete_character',
		});
	}
	return data;
}

async function errorFromResponse(res) {
	try {
		await readJson(res);
	} catch (err) {
		return err;
	}
	return new Error(`The request failed (HTTP ${res.status}).`);
}

/**
 * Stream one chat reply as the character. Resolves with the full text.
 * @param {{ message: string, agent: any, history: Array<{role:string,content:string}>, onText: (text: string) => void, signal: AbortSignal }} p
 */
export async function streamReply({ message, agent, history, onText, signal }) {
	const res = await fetch('/api/chat', {
		method: 'POST',
		credentials: 'include',
		headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
		body: JSON.stringify({
			message,
			system_prompt: personaPrompt(agent),
			speech_only: true,
			history: history.slice(-CHAT_HISTORY_LIMIT),
		}),
		signal,
	});
	if (!res.ok) throw await errorFromResponse(res);

	let full = '';
	const handle = (events) => {
		for (const evt of events) {
			if (evt.type === 'chunk' && typeof evt.text === 'string') {
				full += evt.text;
				onText(full);
			} else if (evt.type === 'error') {
				throw Object.assign(new Error(evt.message || 'The reply was interrupted. Try again.'), {
					code: evt.code || 'stream_error',
				});
			}
		}
	};

	if (!res.body?.getReader) {
		handle(parseSse(`${await res.text()}\n\n`).events);
		return full;
	}
	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		const parsed = parseSse(buffer);
		buffer = parsed.rest;
		handle(parsed.events);
	}
	handle(parseSse(`${buffer}\n\n`).events);
	return full;
}

// ── Page ────────────────────────────────────────────────────────────────────

/**
 * @param {{ navigate?: (href: string) => void }} [options]
 */
export function init({ navigate = (href) => window.location.assign(href) } = {}) {
	const $ = (id) => document.getElementById(id);
	const el = {
		form: $('ia-form'),
		idea: $('ia-idea'),
		count: $('ia-count'),
		go: $('ia-go'),
		examples: $('ia-examples'),
		steps: $('ia-steps'),
		error: $('ia-error'),
		errorTitle: $('ia-error-title'),
		errorBody: $('ia-error-body'),
		retry: $('ia-retry'),
		result: $('ia-result'),
		name: $('ia-name'),
		handle: $('ia-handle'),
		tagline: $('ia-tagline'),
		meta: $('ia-meta'),
		persona: $('ia-persona'),
		keep: $('ia-keep'),
		again: $('ia-again'),
		copy: $('ia-copy'),
		keepNote: $('ia-keep-note'),
		chat: $('ia-chat'),
		log: $('ia-log'),
		starters: $('ia-starters'),
		ask: $('ia-ask'),
		askInput: $('ia-ask-input'),
		send: $('ia-send'),
		stageWrap: document.querySelector('.ia-stage-wrap'),
		stage: $('ia-stage'),
		stageEmpty: $('ia-stage-empty'),
		badge: $('ia-stage-badge'),
		bodies: $('ia-bodies'),
	};

	const state = {
		idea: '',
		result: null,
		body: null,
		busy: false,
		keeping: false,
		replying: false,
		keepLabel: '',
		avatarIds: {},
		agentId: null,
		chat: [],
		generation: 0,
		generateCtl: null,
		chatCtl: null,
		catalog: null,
		stage: null,
		stagePromise: null,
		noWebgl: false,
	};

	// ── small view helpers ──

	function show(node, visible) {
		if (node) node.hidden = !visible;
	}

	function syncGo() {
		el.go.disabled = state.busy || !ideaReady(el.idea.value);
		el.go.toggleAttribute('aria-busy', state.busy);
	}

	function syncCount() {
		const n = el.idea.value.length;
		el.count.textContent = `${n} / ${IDEA_MAX}`;
		el.count.dataset.over = n >= IDEA_MAX ? '1' : '0';
	}

	function setStep(name, value) {
		const step = el.steps.querySelector(`[data-step="${name}"]`);
		if (step) step.dataset.state = value;
	}

	function resetSteps() {
		for (const name of ['write', 'cast', 'move']) setStep(name, 'idle');
	}

	function showError(view) {
		el.errorTitle.textContent = view.title;
		el.errorBody.textContent = view.body;
		show(el.retry, view.retry);
		show(el.error, true);
		el.error.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
	}

	function setKeepNote(content, { error = false } = {}) {
		el.keepNote.replaceChildren();
		el.keepNote.classList.toggle('is-error', error);
		if (error) el.keepNote.setAttribute('role', 'alert');
		else el.keepNote.removeAttribute('role');
		if (!content) {
			show(el.keepNote, false);
			return;
		}
		for (const part of [].concat(content)) {
			el.keepNote.append(typeof part === 'string' ? document.createTextNode(part) : part);
		}
		show(el.keepNote, true);
	}

	function link(href, text) {
		const a = document.createElement('a');
		a.href = href;
		a.textContent = text;
		return a;
	}

	function pill(label, title) {
		const span = document.createElement('span');
		span.className = 'ia-pill';
		span.textContent = label;
		if (title) span.title = title;
		return span;
	}

	function renderMeta() {
		const { result, body } = state;
		el.meta.replaceChildren(
			pill(`Mood: ${result.agent.mood}`, 'The tone the character was written in'),
			pill(`Body: ${body.label}`, body.blurb),
			pill(`Move: ${result.move.label}`, `Animation clip ${result.move.clip}`),
			pill(
				body.can_emote ? 'Face: expressive' : 'Face: body only',
				body.can_emote
					? 'This body has facial blendshapes, so it can show expressions.'
					: 'This body has no facial blendshapes. Pick another body for expressions.',
			),
			pill(`Written by ${result.provider}`, `Model ${result.model}`),
		);
	}

	// ── generate ──

	function setLoadingCard(loading) {
		el.result.classList.toggle('is-loading', loading);
		el.result.toggleAttribute('aria-busy', loading);
	}

	function lockInputs(locked) {
		state.busy = locked;
		syncGo();
		el.idea.readOnly = locked;
		for (const chip of el.examples.querySelectorAll('.ia-chip')) chip.disabled = locked;
		for (const btn of el.bodies.querySelectorAll('button')) btn.disabled = locked;
	}

	async function generate(idea) {
		const run = ++state.generation;
		state.generateCtl?.abort();
		state.chatCtl?.abort();
		const ctl = new AbortController();
		state.generateCtl = ctl;
		state.idea = idea;
		state.result = null;
		state.agentId = null;
		state.avatarIds = {};
		clearDraft();

		lockInputs(true);
		show(el.error, false);
		show(el.chat, false);
		setKeepNote(null);
		resetSteps();
		show(el.steps, true);
		setStep('write', 'active');
		el.name.textContent = '';
		el.handle.textContent = '';
		el.tagline.textContent = '';
		el.persona.textContent = '';
		el.meta.replaceChildren();
		setLoadingCard(true);
		show(el.result, true);
		el.stageWrap?.classList.add('is-loading');

		let result;
		try {
			result = await requestAgent(idea, ctl.signal);
		} catch (err) {
			if (run !== state.generation) return;
			show(el.result, false);
			show(el.steps, false);
			el.stageWrap?.classList.remove('is-loading');
			lockInputs(false);
			showError(errorView(err));
			return;
		}
		if (run !== state.generation) return;

		setStep('write', 'done');
		setLoadingCard(false);
		present(result);
		lockInputs(false);
		await cast(result, run);
	}

	function present(result) {
		state.result = result;
		state.body = result.body;
		const { agent } = result;
		el.name.textContent = agent.name;
		el.handle.textContent = `@${agent.handle}`;
		el.tagline.textContent = agent.tagline;
		el.persona.textContent = agent.personality;
		renderMeta();
		el.keep.disabled = false;
		el.keep.removeAttribute('aria-busy');
		if (state.keepLabel) el.keep.textContent = state.keepLabel;
		state.keepLabel = '';
		openChat(agent);
		loadCatalog();
	}

	async function ensureStage() {
		if (state.stage) return state.stage;
		if (state.noWebgl) return null;
		state.stagePromise ??= import('./instant-agent-stage.js').then(({ createStage }) => createStage(el.stage));
		const stage = await state.stagePromise;
		if (!stage) {
			state.noWebgl = true;
			const message = el.stageEmpty.querySelector('span');
			if (message) {
				message.textContent = 'This device cannot draw 3D, so your agent is chat-only here. The conversation works the same.';
			}
			show(el.stageEmpty, true);
		}
		state.stage = stage;
		return stage;
	}

	function setBadge(text) {
		el.badge.textContent = text;
		show(el.badge, Boolean(text));
	}

	/** Load the cast body onto the stage and play the move. */
	async function cast(result, run) {
		setStep('cast', 'active');
		const stage = await ensureStage().catch((err) => {
			console.warn('[instant] stage unavailable', err);
			return null;
		});
		if (run !== state.generation) return;
		if (!stage) {
			el.stageWrap?.classList.remove('is-loading');
			show(el.steps, false);
			return;
		}
		const ok = await playOn(stage, state.body, result.move, run, {
			onBodyReady: () => {
				setStep('cast', 'done');
				setStep('move', 'active');
			},
		});
		if (run !== state.generation) return;
		if (ok) setStep('move', 'done');
		show(el.steps, false);
	}

	async function playOn(stage, body, move, run, hooks = {}) {
		el.stageWrap?.classList.add('is-loading');
		try {
			const { moved } = await stage.loadBody(body.glb, move, hooks);
			if (run !== state.generation) return false;
			show(el.stageEmpty, false);
			setBadge(`${body.label} · ${moved ? move.label : 'Standing by'}`);
			return true;
		} catch (err) {
			if (run !== state.generation) return false;
			console.warn('[instant] body failed to load', err);
			setBadge('The body could not load. Pick another below.');
			return false;
		} finally {
			el.stageWrap?.classList.remove('is-loading');
		}
	}

	// ── body swap ──

	async function loadCatalog() {
		if (!state.catalog) {
			try {
				const res = await fetch('/api/instant-agent', { headers: { accept: 'application/json' } });
				const bodies = (await readJson(res)).bodies;
				if (!Array.isArray(bodies) || bodies.length === 0) throw new Error('the catalog answered without bodies');
				state.catalog = bodies;
			} catch (err) {
				console.warn('[instant] body catalog unavailable', err);
				return;
			}
		}
		renderBodies();
	}

	function renderBodies() {
		const buttons = state.catalog.map((body) => {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'ia-body-btn';
			btn.textContent = body.label;
			btn.title = body.blurb;
			btn.setAttribute('aria-pressed', String(body.id === state.body?.id));
			btn.addEventListener('click', () => swapBody(body));
			return btn;
		});
		el.bodies.replaceChildren(...buttons);
		show(el.bodies, true);
	}

	async function swapBody(body) {
		if (!state.result || state.busy || body.id === state.body?.id) return;
		const run = state.generation;
		state.body = body;
		renderMeta();
		renderBodies();
		const stage = await ensureStage().catch(() => null);
		if (!stage) return;
		await playOn(stage, body, state.result.move, run);
	}

	// ── chat ──

	function addMessage(kind, text) {
		const div = document.createElement('div');
		div.className = `ia-msg is-${kind}`;
		div.textContent = text;
		el.log.append(div);
		el.log.scrollTop = el.log.scrollHeight;
		return div;
	}

	function openChat(agent) {
		state.chat = [];
		el.log.replaceChildren();
		addMessage('agent', agent.greeting);
		el.starters.replaceChildren(
			...agent.starters.map((text) => {
				const chip = document.createElement('button');
				chip.type = 'button';
				chip.className = 'ia-chip';
				chip.textContent = text;
				chip.addEventListener('click', () => ask(text));
				return chip;
			}),
		);
		el.askInput.value = '';
		syncSend();
		show(el.chat, true);
	}

	function syncSend() {
		el.send.disabled = state.replying || el.askInput.value.trim().length === 0;
	}

	async function ask(message) {
		const text = message.trim();
		if (!text || state.replying || !state.result) return;
		state.replying = true;
		const ctl = new AbortController();
		state.chatCtl = ctl;
		const agent = state.result.agent;
		addMessage('you', text);
		el.askInput.value = '';
		el.askInput.style.height = '';
		syncSend();
		const bubble = addMessage('agent', '');
		bubble.classList.add('ia-typing');
		const history = state.chat.slice();
		try {
			const reply = await streamReply({
				message: text,
				agent,
				history,
				signal: ctl.signal,
				onText: (full) => {
					bubble.classList.remove('ia-typing');
					bubble.textContent = full;
					el.log.scrollTop = el.log.scrollHeight;
				},
			});
			if (!reply.trim()) throw new Error('The agent did not answer that one. Try asking it again.');
			state.chat.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
		} catch (err) {
			if (ctl.signal.aborted) {
				bubble.remove();
				return;
			}
			bubble.classList.remove('ia-typing', 'is-agent');
			bubble.classList.add('is-error');
			bubble.textContent = err?.status
				? err.message
				: err?.message || 'The reply could not be delivered. Check your connection and try again.';
		} finally {
			if (state.chatCtl === ctl) state.replying = false;
			syncSend();
		}
	}

	// ── keep ──

	function signInHref() {
		return `/login?next=${encodeURIComponent(RETURN_PATH)}`;
	}

	function persistDraft() {
		return writeDraft({
			idea: state.idea,
			result: { ...state.result, body: state.body },
			avatarIds: state.avatarIds,
			agentId: state.agentId,
		});
	}

	function sendToSignIn({ redirect = true } = {}) {
		persistDraft();
		const href = signInHref();
		setKeepNote(['Sign in to keep this agent. Your draft is saved on this device for two hours. ', link(href, 'Sign in')]);
		if (redirect) navigate(href);
	}

	const isSignedOut = (err) => err?.status === 401 || err?.code === 'not_signed_in' || err?.redirected === true;

	async function apiJson(apiFetch, method, url, body) {
		const res = await apiFetch(url, {
			method,
			allowAnonymous: true,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
		});
		return readJson(res);
	}

	async function keep({ auto = false } = {}) {
		if (state.keeping || !state.result) return;
		state.keeping = true;
		el.keep.disabled = true;
		el.keep.setAttribute('aria-busy', 'true');
		setKeepNote('Saving your agent to your account.');
		try {
			const [{ apiFetch }, { getMe, saveRemoteGlbToAccount }] = await Promise.all([
				import('./api.js'),
				import('./account.js'),
			]);
			let me;
			try {
				me = await getMe();
			} catch (err) {
				throw Object.assign(new Error('Could not check whether you are signed in. Try again in a moment.'), {
					cause: err,
				});
			}
			if (!me) {
				// Back from sign-in without a session: show the link, do not bounce
				// the visitor to the login page a second time.
				sendToSignIn({ redirect: !auto });
				el.keep.disabled = false;
				return;
			}

			const { agent } = state.result;
			const body = state.body;
			if (!state.avatarIds[body.id]) {
				setKeepNote(`Uploading the ${body.label} body to your account.`);
				const avatar = await saveRemoteGlbToAccount(
					new URL(body.glb, window.location.origin).href,
					{
						name: `${agent.name} body`,
						source: 'instant-agent',
						visibility: 'private',
						source_meta: { generator: 'instant-agent', library_body: body.id },
					},
				);
				state.avatarIds[body.id] = avatar.id;
			}

			if (!state.agentId) {
				setKeepNote(`Creating ${agent.name}.`);
				const created = await apiJson(apiFetch, 'POST', '/api/agents', {
					name: agent.name,
					description: agent.tagline,
					avatar_id: state.avatarIds[body.id],
				});
				if (!created?.agent?.id) {
					throw new Error('The agent was not created: the server returned no id. Try again.');
				}
				state.agentId = created.agent.id;
			}

			setKeepNote(`Writing ${agent.name}'s personality.`);
			await apiJson(apiFetch, 'PUT', `/api/agents/${state.agentId}`, { persona_prompt: agent.personality });

			clearDraft();
			state.keepLabel = el.keep.textContent;
			el.keep.textContent = 'Kept';
			setKeepNote([
				`${agent.name} is saved to your account. `,
				link(`/agents/${state.agentId}`, 'Open its page'),
				' or ',
				link('/create', 'refine it in the editor'),
				'.',
			]);
		} catch (err) {
			if (isSignedOut(err)) {
				sendToSignIn({ redirect: !auto });
				el.keep.disabled = false;
				return;
			}
			const saved = state.agentId ? ' The agent exists in your account; try again to finish saving it.' : '';
			setKeepNote(`${err?.message || 'The agent could not be saved.'}${saved}`, { error: true });
			el.keep.disabled = false;
		} finally {
			state.keeping = false;
			el.keep.removeAttribute('aria-busy');
		}
	}

	async function copyPersonality() {
		if (!state.result) return;
		const previous = el.copy.textContent;
		try {
			await navigator.clipboard.writeText(state.result.agent.personality);
			el.copy.textContent = 'Copied';
		} catch {
			const range = document.createRange();
			range.selectNodeContents(el.persona);
			const selection = window.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			el.copy.textContent = 'Selected, press copy';
		}
		el.copy.disabled = true;
		await new Promise((resolve) => setTimeout(resolve, 1600));
		el.copy.textContent = previous;
		el.copy.disabled = false;
	}

	// ── wiring ──

	for (const text of EXAMPLES) {
		const chip = document.createElement('button');
		chip.type = 'button';
		chip.className = 'ia-chip';
		chip.textContent = text;
		chip.addEventListener('click', () => {
			el.idea.value = text;
			syncCount();
			generate(text);
		});
		el.examples.append(chip);
	}

	let warmed = false;
	el.idea.addEventListener('focus', () => {
		if (warmed) return;
		warmed = true;
		import('./instant-agent-stage.js').catch((err) => console.warn('[instant] stage warm-up failed', err));
	});
	el.idea.addEventListener('input', () => {
		syncCount();
		syncGo();
	});
	el.idea.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !el.go.disabled) {
			event.preventDefault();
			el.form.requestSubmit();
		}
	});
	el.form.addEventListener('submit', (event) => {
		event.preventDefault();
		const idea = el.idea.value.trim();
		if (state.busy || !ideaReady(idea)) return;
		generate(idea);
	});
	el.retry.addEventListener('click', () => {
		if (state.idea && !state.busy) generate(state.idea);
	});
	el.again.addEventListener('click', () => {
		if (state.idea && !state.busy) generate(state.idea);
	});
	el.keep.addEventListener('click', () => keep());
	el.copy.addEventListener('click', copyPersonality);

	el.askInput.addEventListener('input', () => {
		el.askInput.style.height = 'auto';
		el.askInput.style.height = `${Math.min(el.askInput.scrollHeight, 140)}px`;
		syncSend();
	});
	el.askInput.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
			event.preventDefault();
			ask(el.askInput.value);
		}
	});
	el.ask.addEventListener('submit', (event) => {
		event.preventDefault();
		ask(el.askInput.value);
	});

	window.addEventListener('pagehide', (event) => {
		if (!event.persisted) state.stage?.dispose();
	});

	syncCount();
	syncGo();

	// Returning from sign-in with ?keep=1: restore the draft without writing the
	// character again, then finish saving it if the session now exists.
	const params = new URLSearchParams(window.location.search);
	if (params.get('keep') === '1') {
		window.history.replaceState(null, '', window.location.pathname);
		const draft = readDraft();
		if (draft) {
			state.idea = draft.idea;
			state.avatarIds = draft.avatarIds || {};
			state.agentId = draft.agentId || null;
			el.idea.value = draft.idea;
			syncCount();
			syncGo();
			show(el.result, true);
			present(draft.result);
			cast(draft.result, state.generation).then(() => keep({ auto: true }));
		}
	}

	return { generate, keep, state };
}

if (typeof document !== 'undefined' && document.getElementById('ia-form')) {
	init();
}
