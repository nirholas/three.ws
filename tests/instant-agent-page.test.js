// @vitest-environment jsdom
/**
 * The /instant page driver (src/instant-agent.js) against the real markup in
 * pages/instant.html.
 *
 * Wiring: the page was committed with a script tag pointing at a file that did
 * not exist, no Vite input and no route, so it shipped dead. These checks keep
 * the page, the build and the route table pointing at each other.
 *
 * Behaviour: fetch is stubbed at the network boundary only. The driver, the
 * markup and the shared readJson/error handling are the real ones, which is what
 * proves the API's own sentence is what the visitor reads.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = (p) => resolve(process.cwd(), p);
const pageHtml = readFileSync(root('pages/instant.html'), 'utf8');
const driverSource = readFileSync(root('src/instant-agent.js'), 'utf8');

describe('instant page wiring', () => {
	it('loads a driver script that exists', () => {
		const match = pageHtml.match(/<script[^>]+type="module"[^>]+src="(\/src\/instant-agent\.js)"/);
		expect(match).not.toBeNull();
		expect(existsSync(root('src/instant-agent.js'))).toBe(true);
		expect(existsSync(root('src/instant-agent-stage.js'))).toBe(true);
		expect(existsSync(root('public/instant.css'))).toBe(true);
	});

	it('is a Vite build input and has a dev route', () => {
		const vite = readFileSync(root('vite.config.js'), 'utf8');
		expect(vite).toContain("instant: resolve(__dirname, 'pages/instant.html')");
		expect(vite).toContain("'/instant': resolve(root, 'pages/instant.html')");
		expect(vite).toContain("'/instant/': resolve(root, 'pages/instant.html')");
	});

	it('routes /instant and /instant/ to the built page exactly once each', () => {
		const { routes } = JSON.parse(readFileSync(root('vercel.json'), 'utf8'));
		const claims = routes.filter((r) => r.src === '/instant' || r.src === '/instant/');
		expect(claims.map((r) => `${r.src} -> ${r.dest}`).sort()).toEqual([
			'/instant -> /instant.html',
			'/instant/ -> /instant.html',
		]);
	});

	it('only reads element ids that the markup defines', () => {
		const ids = [...driverSource.matchAll(/\$\('([a-z-]+)'\)/g)].map((m) => m[1]);
		expect(ids.length).toBeGreaterThan(20);
		for (const id of new Set(ids)) expect(pageHtml, `#${id}`).toContain(`id="${id}"`);
	});
});

describe('pure helpers', () => {
	let helpers;
	beforeEach(async () => {
		vi.resetModules();
		document.body.innerHTML = '';
		helpers = await import('../src/instant-agent.js');
	});

	it('requires a real brief before the button enables', () => {
		expect(helpers.ideaReady('')).toBe(false);
		expect(helpers.ideaReady('   short  ')).toBe(false);
		expect(helpers.ideaReady('a patient tutor')).toBe(true);
	});

	it('parses complete SSE events and keeps the unread tail', () => {
		const { events, rest } = helpers.parseSse(
			'data: {"type":"chunk","text":"Hi"}\n\n: keep-alive\n\ndata: {"type":"chunk","text":" there"}\r\n\r\ndata: {"type":"do',
		);
		expect(events).toEqual([
			{ type: 'chunk', text: 'Hi' },
			{ type: 'chunk', text: ' there' },
		]);
		expect(rest).toBe('data: {"type":"do');
	});

	it('maps failures to a view that uses the server sentence and never a raw code', () => {
		const llm = helpers.errorView(Object.assign(new Error('Agent generation is not available right now.'), { status: 503, code: 'llm_unavailable' }));
		expect(llm).toEqual({ title: 'Agent writing is resting', body: 'Agent generation is not available right now.', retry: true });
		expect(helpers.errorView(Object.assign(new Error('Slow down.'), { status: 429, code: 'rate_limited' })).retry).toBe(true);
		const bad = helpers.errorView(Object.assign(new Error('Describe the agent in a few more words.'), { status: 400, code: 'idea_too_short' }));
		expect(bad.retry).toBe(false);
		expect(bad.body).not.toContain('idea_too_short');
		expect(helpers.errorView(new TypeError('Failed to fetch')).title).toBe('Could not reach three.ws');
		expect(helpers.errorView(Object.assign(new Error('x'), { name: 'TimeoutError' })).retry).toBe(true);
	});

	it('expires a stored draft after two hours and rejects malformed ones', () => {
		const store = new Map();
		const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
		const result = { agent: { name: 'Lumi' }, body: { id: 'studio' } };
		helpers.writeDraft({ idea: 'x', result }, storage, 1_000);
		expect(helpers.readDraft(storage, 1_000 + 60_000)?.result.agent.name).toBe('Lumi');
		expect(helpers.readDraft(storage, 1_000 + 2 * 60 * 60 * 1000 + 1)).toBeNull();
		store.set('tws.instant.draft.v1', '{not json');
		expect(helpers.readDraft(storage)).toBeNull();
	});

	it('builds a persona prompt that names the character and stays inside the chat limit', () => {
		const prompt = helpers.personaPrompt({ name: 'Lumi', personality: 'You are Lumi.'.repeat(300) });
		expect(prompt.length).toBeLessThanOrEqual(2000);
		expect(helpers.personaPrompt({ name: 'Lumi', personality: 'You are Lumi.' })).toContain('Your name is Lumi.');
	});
});

describe('page behaviour', () => {
	const result = {
		agent: {
			name: 'Lumi',
			handle: 'lighthouse-lumi',
			tagline: 'Guiding through storms',
			personality: 'You are Lumi, a cheerful lighthouse keeper.',
			greeting: 'Stormy nights are my favorite!',
			starters: ["What's the forecast?", 'How tall is your tower?', 'Do you get scared?'],
			mood: 'energetic',
		},
		body: { id: 'realistic-male', label: 'Rex', glb: '/avatars/realistic-male.glb', blurb: 'Steady.', canonical_bones: 52, can_emote: true },
		move: { clip: 'av-conductor', label: 'Hands leading the tempo', resting: 'av-idle-breath' },
		idea: 'a cheerful lighthouse keeper',
		provider: 'cloudflare',
		model: 'llama',
	};
	const jsonResponse = (status, body) =>
		new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
	const sseResponse = (frames) => {
		const enc = new TextEncoder();
		return new Response(
			new ReadableStream({
				start(controller) {
					for (const frame of frames) controller.enqueue(enc.encode(frame));
					controller.close();
				},
			}),
			{ status: 200, headers: { 'content-type': 'text/event-stream' } },
		);
	};
	const $ = (id) => document.getElementById(id);

	let fetchMock;
	async function mount(handler) {
		fetchMock = vi.fn(async (url, init) => handler(String(url), init));
		vi.stubGlobal('fetch', fetchMock);
		vi.resetModules();
		document.body.innerHTML = pageHtml.match(/<body[^>]*>([\s\S]*)<\/body>/)[1];
		window.history.replaceState(null, '', '/instant');
		window.localStorage.clear();
		await import('../src/instant-agent.js');
	}
	async function submit(idea) {
		const input = $('ia-idea');
		input.value = idea;
		input.dispatchEvent(new Event('input', { bubbles: true }));
		expect($('ia-go').disabled).toBe(false);
		$('ia-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
	}

	beforeEach(() => {
		// jsdom has no WebGL: report it the way a browser with WebGL off does.
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('starts with the button disabled and the five examples offered', async () => {
		await mount(() => jsonResponse(200, {}));
		expect($('ia-go').disabled).toBe(true);
		expect($('ia-examples').querySelectorAll('.ia-chip')).toHaveLength(5);
		expect($('ia-result').hidden).toBe(true);
	});

	it('shows the API error_description when a request is refused, and no retry for a 400', async () => {
		await mount(() =>
			jsonResponse(400, { error: 'idea_rejected', error_description: 'That idea cannot be turned into an agent.' }),
		);
		await submit('something that gets refused');
		await vi.waitFor(() => expect($('ia-error').hidden).toBe(false));
		expect($('ia-error-body').textContent).toBe('That idea cannot be turned into an agent.');
		expect($('ia-error-body').textContent).not.toContain('idea_rejected');
		expect($('ia-retry').hidden).toBe(true);
		expect($('ia-result').hidden).toBe(true);
		expect($('ia-go').disabled).toBe(false);
	});

	it('shows the llm_unavailable sentence for a 503 and offers a retry that calls the API again', async () => {
		let calls = 0;
		await mount(() => {
			calls++;
			return jsonResponse(503, { error: 'llm_unavailable', error_description: 'Agent generation is not available right now.' });
		});
		await submit('a cheerful lighthouse keeper who loves storms');
		await vi.waitFor(() => expect($('ia-error').hidden).toBe(false));
		expect($('ia-error-title').textContent).toBe('Agent writing is resting');
		expect($('ia-error-body').textContent).toBe('Agent generation is not available right now.');
		expect($('ia-retry').hidden).toBe(false);
		$('ia-retry').click();
		await vi.waitFor(() => expect(calls).toBe(2));
	});

	it('says a network failure is a connection problem, not a server code', async () => {
		await mount(() => {
			throw new TypeError('Failed to fetch');
		});
		await submit('a cheerful lighthouse keeper who loves storms');
		await vi.waitFor(() => expect($('ia-error').hidden).toBe(false));
		expect($('ia-error-title').textContent).toBe('Could not reach three.ws');
		expect($('ia-retry').hidden).toBe(false);
	});

	it('renders the written character, opens the chat, and never injects model text as HTML', async () => {
		const hostile = { ...result, agent: { ...result.agent, name: '<img src=x onerror=alert(1)>Lumi' } };
		await mount((url) => (url.endsWith('/api/instant-agent') ? jsonResponse(200, hostile) : jsonResponse(404, {})));
		await submit('a cheerful lighthouse keeper who loves storms');
		await vi.waitFor(() => expect($('ia-name').textContent).toContain('Lumi'));
		expect($('ia-name').querySelector('img')).toBeNull();
		expect($('ia-handle').textContent).toBe('@lighthouse-lumi');
		expect($('ia-tagline').textContent).toBe('Guiding through storms');
		expect($('ia-persona').textContent).toBe(result.agent.personality);
		expect($('ia-result').classList.contains('is-loading')).toBe(false);
		expect($('ia-chat').hidden).toBe(false);
		expect($('ia-log').textContent).toContain('Stormy nights are my favorite!');
		expect([...$('ia-starters').querySelectorAll('.ia-chip')].map((c) => c.textContent)).toEqual(result.agent.starters);
		const post = fetchMock.mock.calls.find(([u, i]) => String(u).endsWith('/api/instant-agent') && i?.method === 'POST');
		expect(JSON.parse(post[1].body)).toEqual({ idea: 'a cheerful lighthouse keeper who loves storms' });
	});

	it('falls back to a chat-only message when the device cannot draw 3D', async () => {
		await mount((url) => (url.endsWith('/api/instant-agent') ? jsonResponse(200, result) : jsonResponse(404, {})));
		await submit('a cheerful lighthouse keeper who loves storms');
		await vi.waitFor(() => expect($('ia-stage-empty').textContent).toContain('chat-only'));
		expect($('ia-stage-empty').hidden).toBe(false);
		expect($('ia-chat').hidden).toBe(false);
	});

	it('streams a reply from /api/chat as the character, with the persona as the system prompt', async () => {
		await mount((url) => {
			if (url.endsWith('/api/instant-agent')) return jsonResponse(200, result);
			if (url.endsWith('/api/chat')) {
				return sseResponse([
					'data: {"type":"chunk","text":"A storm is "}\n\n',
					'data: {"type":"chunk","text":"coming."}\n\ndata: {"type":"done"}\n\n',
				]);
			}
			return jsonResponse(404, {});
		});
		await submit('a cheerful lighthouse keeper who loves storms');
		await vi.waitFor(() => expect($('ia-chat').hidden).toBe(false));
		$('ia-starters').querySelector('.ia-chip').click();
		await vi.waitFor(() => expect($('ia-log').textContent).toContain('A storm is coming.'));
		const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/chat'));
		const sent = JSON.parse(call[1].body);
		expect(sent.message).toBe("What's the forecast?");
		expect(sent.speech_only).toBe(true);
		expect(sent.system_prompt).toContain('You are Lumi');
		expect(sent.system_prompt).toContain('Your name is Lumi.');
	});

	it("shows the chat API's own sentence when a message is refused", async () => {
		await mount((url) => {
			if (url.endsWith('/api/instant-agent')) return jsonResponse(200, result);
			if (url.endsWith('/api/chat')) {
				return jsonResponse(429, { error: 'rate_limited', error_description: 'You are sending messages too quickly. Wait a few seconds.' });
			}
			return jsonResponse(404, {});
		});
		await submit('a cheerful lighthouse keeper who loves storms');
		await vi.waitFor(() => expect($('ia-chat').hidden).toBe(false));
		$('ia-ask-input').value = 'hello there';
		$('ia-ask-input').dispatchEvent(new Event('input', { bubbles: true }));
		$('ia-ask').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
		await vi.waitFor(() => expect($('ia-log').querySelector('.ia-msg.is-error')).not.toBeNull());
		expect($('ia-log').querySelector('.ia-msg.is-error').textContent).toBe(
			'You are sending messages too quickly. Wait a few seconds.',
		);
	});

	it('sends a signed-out visitor to sign in with a return URL and keeps the draft', async () => {
		await mount((url) => {
			if (url.endsWith('/api/instant-agent')) return jsonResponse(200, result);
			if (url.includes('/api/auth/me')) return jsonResponse(401, { error: 'unauthorized', error_description: 'sign in required' });
			return jsonResponse(404, {});
		});
		const navigate = vi.fn();
		vi.resetModules();
		const { init } = await import('../src/instant-agent.js');
		document.body.innerHTML = pageHtml.match(/<body[^>]*>([\s\S]*)<\/body>/)[1];
		init({ navigate });
		await submit('a cheerful lighthouse keeper who loves storms');
		await vi.waitFor(() => expect($('ia-chat').hidden).toBe(false));
		$('ia-keep').click();
		await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('/login?next=%2Finstant%3Fkeep%3D1'));
		const draft = JSON.parse(window.localStorage.getItem('tws.instant.draft.v1'));
		expect(draft.result.agent.name).toBe('Lumi');
		expect($('ia-keep-note').textContent).toContain('Sign in to keep this agent');
	});
});
