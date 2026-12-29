#!/usr/bin/env node
/**
 * Set up a test Home Assistant to use this satellite.
 *
 * Adds four Wyoming services (speech to text, text to speech, wake word and this
 * satellite), builds an Assist pipeline from them and selects that pipeline on
 * the satellite. Nothing else in Home Assistant changes unless you ask:
 *
 *   --set-preferred       also make it the default pipeline of the whole instance
 *   --replace-existing    first delete EVERY Wyoming entry, including your own
 *
 * Home Assistant does not notice duplicates, so a second run without
 * --replace-existing adds the four services again.
 *
 *   HOME_ASSISTANT_TOKEN=... node scripts/provision-ha-pipeline.mjs \
 *     --url http://localhost:8123 --satellite 192.168.1.20:10700 \
 *     --stt whisper:10300 --tts piper:10200 --wake openwakeword:10400
 */

import { parseArgs } from 'node:util';
import { WebSocket } from 'ws';

const text = (fallback) => ({ type: 'string', default: fallback });
const { values } = parseArgs({
	options: {
		url: text(process.env.HOME_ASSISTANT_URL || 'http://localhost:8123'),
		token: text(process.env.HOME_ASSISTANT_TOKEN || ''),
		stt: text('whisper:10300'),
		tts: text('piper:10200'),
		wake: text('openwakeword:10400'),
		satellite: text('host.docker.internal:10700'),
		'pipeline-name': text('three.ws satellite'),
		'wake-word': text('okay_nabu'),
		'set-preferred': { type: 'boolean', default: false },
		'replace-existing': { type: 'boolean', default: false },
	},
});

const HA = values.url.replace(/\/+$/, '');
const TOKEN = values.token;
const SERVICES = { stt: values.stt, tts: values.tts, wake: values.wake, satellite: values.satellite };
const PIPELINE_NAME = values['pipeline-name'];
// The id openWakeWord advertises, such as `okay_nabu` or `hey_jarvis`. A model
// filename like `ok_nabu_v0.1` is accepted too, and then never matches.
const WAKE_WORD = values['wake-word'];

if (!TOKEN) {
	console.error('a long-lived access token is required: --token <token>, or HOME_ASSISTANT_TOKEN');
	process.exit(2);
}

const log = (...a) => console.error('[provision]', ...a);

async function rest(path, { method = 'GET', body } = {}) {
	const res = await fetch(`${HA}${path}`, {
		method,
		headers: {
			authorization: `Bearer ${TOKEN}`,
			...(body === undefined ? {} : { 'content-type': 'application/json' }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await res.text();
	let json = null;
	try {
		json = JSON.parse(text);
	} catch {
		/* a non-JSON body is reported as text below */
	}
	if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
	return json;
}

/** Add one Wyoming service through the config flow. Returns its entry id. */
async function addWyoming(hostPort) {
	const [host, portRaw] = hostPort.split(':');
	const port = Number(portRaw);
	const flow = await rest('/api/config/config_entries/flow', {
		method: 'POST',
		body: { handler: 'wyoming', show_advanced_options: false },
	});
	const result = await rest(`/api/config/config_entries/flow/${flow.flow_id}`, {
		method: 'POST',
		body: { host, port },
	});
	if (result.type === 'create_entry') return { title: result.title, entryId: result.result.entry_id };
	const reason = result.errors?.base || result.reason || result.type;
	throw new Error(`Home Assistant could not add ${hostPort}: ${reason}`);
}

/** One authenticated WebSocket to Home Assistant, with request/response ids. */
async function connectWs() {
	const url = `${HA.replace(/^http/, 'ws')}/api/websocket`;
	const socket = new WebSocket(url);
	let id = 1;
	const pending = new Map();
	const gone = () => new Error('Home Assistant closed the connection');

	await new Promise((resolve, reject) => {
		socket.on('error', reject);
		// Without this nothing would keep Node running, and it would exit as if all went well.
		socket.on('close', () => {
			reject(gone());
			for (const waiter of pending.values()) waiter.reject(gone());
			pending.clear();
		});
		socket.on('message', (raw) => {
			const message = JSON.parse(raw.toString('utf8'));
			if (message.type === 'auth_required') {
				socket.send(JSON.stringify({ type: 'auth', access_token: TOKEN }));
				return;
			}
			if (message.type === 'auth_ok') {
				resolve();
				return;
			}
			if (message.type === 'auth_invalid') {
				reject(new Error('the access token was refused'));
				return;
			}
			const waiter = pending.get(message.id);
			if (!waiter) return;
			pending.delete(message.id);
			if (message.success === false) waiter.reject(new Error(JSON.stringify(message.error)));
			else waiter.resolve(message.result);
		});
	});

	return {
		call: (payload) => new Promise((resolve, reject) => {
			if (socket.readyState !== WebSocket.OPEN) {
				reject(gone());
				return;
			}
			const messageId = id++;
			pending.set(messageId, { resolve, reject });
			socket.send(JSON.stringify({ ...payload, id: messageId }));
		}),
		close: () => socket.close(),
	};
}

const main = async () => {
	const existing = (await rest('/api/config/config_entries/entry')).filter((e) => e.domain === 'wyoming');
	if (values['replace-existing']) {
		for (const entry of existing) {
			await rest(`/api/config/config_entries/entry/${entry.entry_id}`, { method: 'DELETE' });
			log(`removed existing entry "${entry.title}"`);
		}
	} else if (existing.length) {
		log(`keeping ${existing.length} existing Wyoming entries: ${existing.map((e) => e.title).join(', ')}`);
	}

	const entries = {};
	for (const [role, hostPort] of Object.entries(SERVICES)) {
		const { title, entryId } = await addWyoming(hostPort);
		entries[role] = entryId;
		log(`${role} ${hostPort}: added as "${title}"`);
	}

	const ws = await connectWs();
	try {
		// By config entry, not by name: other voice devices have entities of the same kinds.
		const findEntities = async () => {
			const registry = await ws.call({ type: 'config/entity_registry/list' });
			const of = (role, match) => registry.find((e) => e.config_entry_id === entries[role] && match(e))?.entity_id || null;
			const domain = (name) => (e) => e.entity_id.startsWith(`${name}.`);
			return {
				stt: of('stt', domain('stt')),
				tts: of('tts', domain('tts')),
				wake: of('wake', domain('wake_word')),
				satellite: of('satellite', domain('assist_satellite')),
				selector: of('satellite', (e) => domain('select')(e) && e.unique_id.endsWith('-pipeline')),
			};
		};
		// Home Assistant adds the entities shortly after the entry.
		let found = await findEntities();
		for (let i = 0; i < 20 && Object.values(found).includes(null); i += 1) {
			await new Promise((r) => setTimeout(r, 500));
			found = await findEntities();
		}
		const missing = Object.keys(found).filter((k) => !found[k]);
		if (missing.length) throw new Error(`Home Assistant created no entity for: ${missing.join(', ')}`);
		log(Object.entries(found).map(([k, v]) => `${k}=${v}`).join(' '));

		// Use a language tag the engine lists: Home Assistant refuses `en-us` when Piper says `en_US`.
		const languageFor = async (type, engineId, want) => {
			const result = await ws.call({ type, engine_id: engineId }).catch(() => null);
			const supported = result?.provider?.supported_languages || [];
			if (!supported.length) return want;
			const exact = supported.find((l) => l.toLowerCase() === want.toLowerCase());
			if (exact) return exact;
			const prefix = supported.find((l) => l.toLowerCase().startsWith(want.split(/[-_]/)[0].toLowerCase()));
			return prefix || supported[0];
		};
		const sttLanguage = await languageFor('stt/engine/get', found.stt, 'en');
		const ttsLanguage = await languageFor('tts/engine/get', found.tts, 'en_US');
		log(`languages: stt=${sttLanguage} tts=${ttsLanguage}`);

		const pipelines = await ws.call({ type: 'assist_pipeline/pipeline/list' });
		const previous = (pipelines.pipelines || []).find((p) => p.name === PIPELINE_NAME);
		const spec = {
			name: PIPELINE_NAME,
			language: 'en',
			conversation_engine: 'conversation.home_assistant',
			conversation_language: 'en',
			stt_engine: found.stt,
			stt_language: sttLanguage,
			tts_engine: found.tts,
			tts_language: ttsLanguage,
			tts_voice: null,
			wake_word_entity: found.wake,
			wake_word_id: WAKE_WORD,
		};
		const pipeline = previous
			? await ws.call({ type: 'assist_pipeline/pipeline/update', pipeline_id: previous.id, ...spec })
			: await ws.call({ type: 'assist_pipeline/pipeline/create', ...spec });
		log(`pipeline "${PIPELINE_NAME}" ${previous ? 'updated' : 'created'} (${pipeline.id})`);
		if (values['set-preferred']) {
			await ws.call({ type: 'assist_pipeline/pipeline/set_preferred', pipeline_id: pipeline.id });
			log('made it the default pipeline');
		}
		await ws.call({
			type: 'call_service',
			domain: 'select',
			service: 'select_option',
			service_data: { entity_id: found.selector, option: PIPELINE_NAME },
		});

		console.log(JSON.stringify({ pipeline_id: pipeline.id, ...found }, null, '\t'));
	} finally {
		ws.close();
	}
};

main().catch((err) => {
	console.error(`[provision] failed: ${err.message}`);
	process.exit(1);
});
