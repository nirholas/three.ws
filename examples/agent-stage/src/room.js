import { DurableObject } from 'cloudflare:workers';
import { encode } from 'uqr';
import { answer } from './mcp.js';
import { ToolError } from './coinbase.js';
import { runTool } from './tools.js';

const CALLS_PER_MINUTE = 60;
const WAIT_MS = 20_000;

/** One private stage: the screens watching it and the assistant driving it. */
export class Room extends DurableObject {
	calls = { minute: 0, count: 0 };
	waiting = new Map();

	watching() {
		return this.ctx.getWebSockets().length;
	}
	send(event, except) {
		for (const ws of this.ctx.getWebSockets()) {
			if (ws === except) continue;
			try {
				ws.send(JSON.stringify(event));
			} catch {
				// That screen has just closed.
			}
		}
	}
	async show(event) {
		if (event.type === 'checkout') event = { ...event, qr: encode(event.url, { border: 0 }).data.map((r) => r.map(Number).join('')) };
		// Someone who opens the link later sees the same card as everyone else.
		if (event.type !== 'say') await this.ctx.storage.put('last', event);
		this.send(event);
	}
	people(leaving) {
		const count = this.ctx.getWebSockets().filter((ws) => ws !== leaving && ws.readyState === WebSocket.OPEN).length;
		this.send({ type: 'people', count }, leaving);
	}
	busy() {
		const minute = Math.floor(Date.now() / 60_000);
		this.calls = this.calls.minute === minute ? { minute, count: this.calls.count + 1 } : { minute, count: 1 };
		return this.calls.count > CALLS_PER_MINUTE;
	}
	connected(name) {
		this.send({ type: 'connected', name });
	}
	async askApproval(request) {
		const id = crypto.randomUUID();
		await this.ctx.storage.put({ [`a:${id}`]: 'waiting', open: { id, ...request } });
		await this.ctx.storage.delete('last');
		this.send({ type: 'approval', id, ...request });
		return id;
	}
	async approval(id) {
		const status = await this.ctx.storage.get(`a:${id}`);
		if (status !== 'waiting') return status;
		return new Promise((resolve) => {
			const timer = setTimeout(() => done('waiting'), WAIT_MS);
			const done = (value) => {
				clearTimeout(timer);
				this.waiting.delete(id);
				resolve(value);
			};
			this.waiting.set(id, done);
		});
	}

	async fetch(request) {
		if (request.headers.get('upgrade') === 'websocket') {
			if (this.watching() >= 20) return new Response('This stage is full.', { status: 503 });
			const [client, server] = Object.values(new WebSocketPair());
			this.ctx.acceptWebSocket(server);
			// A screen that opens late, or reloads, still gets the question that is waiting.
			const { open, last } = Object.fromEntries(await this.ctx.storage.get(['open', 'last']));
			if (open) server.send(JSON.stringify({ type: 'approval', ...open }));
			else if (last) server.send(JSON.stringify(last));
			this.people();
			return new Response(null, { status: 101, webSocket: client });
		}
		if (this.busy()) return new Response('Too many requests.', { status: 429 });
		let message;
		try {
			message = await request.json();
		} catch {
			return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not valid JSON' } }, { status: 400 });
		}
		const reply = await answer(message, this);
		return reply ? Response.json(reply) : new Response(null, { status: 202 });
	}

	async webSocketMessage(ws, data) {
		let message;
		try {
			message = JSON.parse(data);
		} catch {
			return;
		}
		if (message?.type === 'turn') {
			// One person turns the object, and it turns for everybody.
			const [theta, phi] = [Number(message.theta), Number(message.phi)];
			if (Number.isFinite(theta) && Number.isFinite(phi)) this.send({ type: 'turn', theta, phi }, ws);
			return;
		}
		if (!message || this.busy()) return;
		if (message.type === 'rehearse' || message.type === 'wave') return this.send({ type: message.type });
		if (message.type === 'clear') {
			await this.ctx.storage.delete('last');
			return this.send({ type: 'clear' });
		}
		if (message.type === 'find') {
			try {
				await runTool('show_3d', { what: message.what }, this);
			} catch (err) {
				if (!(err instanceof ToolError)) throw err;
				ws.send(JSON.stringify({ type: 'say', text: err.message }));
			}
			return;
		}
		if (message.type !== 'decide' || !['approved', 'declined'].includes(message.status)) return;
		const key = `a:${String(message.id).slice(0, 40)}`;
		if ((await this.ctx.storage.get(key)) !== 'waiting') return;
		await this.ctx.storage.put(key, message.status);
		if ((await this.ctx.storage.get('open'))?.id === message.id) await this.ctx.storage.delete('open');
		this.waiting.get(message.id)?.(message.status);
		this.send({ type: 'decided', id: message.id, status: message.status });
	}
	webSocketClose(ws, code) {
		this.people(ws);
		ws.close(code === 1005 || code === 1006 ? 1000 : code);
	}
}
