import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { encodeWav } from '../src/client/wav.ts';

export interface Seen {
	path: string;
	auth: string | undefined;
	body: string;
}

export interface FakeThreeWs {
	url: string;
	seen: Seen[];
	/** Chat requests answered 503 before the server starts answering. */
	failChatTimes: number;
	/** What the agent says to a message. */
	reply: (message: string) => { text: string; actions?: unknown[] };
	/** What /api/asr hears. */
	heard: string;
	close: () => Promise<void>;
}

function sine(seconds: number, rate: number): Float32Array {
	const out = new Float32Array(Math.round(seconds * rate));
	for (let i = 0; i < out.length; i += 1) out[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate);
	return out;
}

async function readBody(req: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString('utf8');
}

function json(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { 'content-type': 'application/json' });
	res.end(JSON.stringify(body));
}

/** A local server that speaks the five three.ws endpoints the evals call. */
export async function startFakeThreeWs(): Promise<FakeThreeWs> {
	const state: FakeThreeWs = {
		url: '',
		seen: [],
		failChatTimes: 0,
		reply: (message) => ({ text: `You said: ${message}` }),
		heard: 'hello from the recording',
		close: () => Promise.resolve(),
	};
	const server: Server = createServer((req, res) => {
		void (async () => {
			const path = (req.url ?? '').split('?')[0] ?? '';
			const body = await readBody(req);
			state.seen.push({ path, auth: req.headers.authorization, body });
			if (path === '/api/agents') {
				json(res, 200, { agents: [{ id: 'agent-1', name: 'Test Agent', description: 'fixture' }] });
			} else if (path === '/api/chat') {
				if (state.failChatTimes > 0) {
					state.failChatTimes -= 1;
					json(res, 503, { error: 'rate_limited', retry_after: 0 });
					return;
				}
				const { message } = JSON.parse(body) as { message: string };
				const answer = state.reply(message);
				res.writeHead(200, { 'content-type': 'text/event-stream' });
				const words = answer.text.split(' ');
				for (const [i, word] of words.entries()) {
					const text = i === 0 ? word : ` ${word}`;
					res.write(`data: ${JSON.stringify({ type: 'chunk', text })}\n\n`);
				}
				res.write(
					`data: ${JSON.stringify({ type: 'done', reply: answer.text, actions: answer.actions ?? [], model: 'fixture-model', provider: 'fixture' })}\n\n`,
				);
				res.end();
			} else if (path === '/api/asr') {
				json(res, 200, { text: state.heard, confidence: 0.9, language: 'en' });
			} else if (path === '/api/tts/speak') {
				res.writeHead(200, { 'content-type': 'audio/wav' });
				res.end(Buffer.from(encodeWav(sine(0.3, 44100), 44100)));
			} else {
				json(res, 404, { error: 'not_found' });
			}
		})();
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	state.url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
	state.close = () =>
		new Promise<void>((resolve) => {
			server.closeAllConnections();
			server.close(() => {
				resolve();
			});
		});
	return state;
}
