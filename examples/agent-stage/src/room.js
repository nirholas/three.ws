import { DurableObject } from 'cloudflare:workers';
import { encode } from 'uqr';
import { answer } from './mcp.js';
import { ToolError } from './coinbase.js';
import { readDeal } from './deal.js';
import { board, emptyMarket, link, settlementOf, settles } from './market.js';
import { runTool } from './tools.js';
import { discover } from './x402.js';

const CALLS_PER_MINUTE = 60;
const WAIT_MS = 20_000;
const SESSIONS = 40;
const FOUND_MS = 10 * 60_000; // how long one discovery answer is reused
const DEAL_POLL_MS = 4000;
const DEAL_QUIET_MS = 30 * 60_000; // stop reading a deal that has not changed for this long
const COLORS = ['#1f4fd8', '#0d7a4f', '#b0420e', '#7a2fb8', '#a2196b', '#2a6f86'];
// Money that was paid out can still be refunded, so a deal ends when all of it went back. The events
// can arrive later than the amounts: it is read on until they add up too.
const finished = (d) => d.held === '0' && d.paid_out === '0' && d.events.some((e) => e.payer) && d.returned === d.authorized;
const keyOf = (chainId, hash) => `${chainId}:${hash}`;
const settled = (offer, d) => ({ hash: d.hash, network: d.network, payer: d.payer, receiver: d.receiver, status: d.status, held: d.held, paid_out: d.paid_out, returned: d.returned, ...settles(offer, d) });

/** One private stage: the screens watching it and the assistant driving it. */
export class Room extends DurableObject {
	calls = { minute: 0, count: 0 };
	waiting = new Map();
	found = new Map();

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

	/* ---------- the watercooler ---------- */

	/** A new MCP session gets an id and a name nobody else in the room has. */
	async openSession(clientName) {
		const sessions = (await this.ctx.storage.get('sessions')) ?? {};
		const base = String(clientName || 'Agent').replace(/\s+/g, ' ').trim().slice(0, 32) || 'Agent';
		const taken = new Set(Object.values(sessions).map((s) => s.name));
		let name = base;
		for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
		const sid = crypto.randomUUID().replaceAll('-', '');
		sessions[sid] = { id: sid.slice(0, 12), name, color: COLORS[Object.keys(sessions).length % COLORS.length], at: Date.now() };
		const keep = Object.entries(sessions).sort((a, b) => b[1].at - a[1].at).slice(0, SESSIONS);
		await this.ctx.storage.put('sessions', Object.fromEntries(keep));
		return { sid, agent: sessions[sid] };
	}
	async session(sid) {
		const sessions = (await this.ctx.storage.get('sessions')) ?? {};
		return sessions[String(sid).slice(0, 64)] ?? null;
	}

	/** Reads the board, or changes it with `change` and tells every screen. */
	async market(change) {
		const state = (await this.ctx.storage.get('market')) ?? emptyMarket();
		if (!change) return state;
		const result = change(state);
		await this.ctx.storage.put('market', state);
		this.send({ type: 'board', ...board(state) });
		return result;
	}
	bubble(agent, text, tone) {
		this.send({ type: 'bubble', name: agent?.name ?? 'Stage', color: agent?.color ?? '#14171f', text: String(text).slice(0, 280), tone });
	}

	/** Live x402 resources from discovery, cached, and shown in the "Found on x402" strip. */
	async discovered(query, fetchFn = fetch) {
		const key = String(query ?? '').trim().toLowerCase().slice(0, 60);
		const hit = this.found.get(key);
		const result = hit && Date.now() - hit.at < FOUND_MS ? hit.result : await discover({ query: key, fetchFn });
		if (!hit || hit.result !== result) this.found.set(key, { at: Date.now(), result });
		await this.ctx.storage.put('found', { ...result, at: Date.now() });
		this.send({ type: 'found', ...result });
		return result;
	}

	async attachDeal(offerId, deal, agent) {
		return this.market((m) => {
			const offer = m.offers.find((o) => o.id === offerId.trim().toLowerCase());
			if (!offer) throw new ToolError('There is no offer with that id.');
			if (!offer.deal) throw new ToolError(`Offer ${offer.id} has no agreed deal yet.`);
			if (![offer.deal.buyer.id, offer.deal.seller.id].includes(agent?.id)) throw new ToolError('Only the buyer or the seller can attach a settlement to this deal.');
			link(m, offer, settled(offer, deal));
			const { matches, also_claimed_by } = settlementOf(m, offer);
			return { id: offer.id, matches, also_claimed_by };
		});
	}
	/** Brings every offer that names this payment up to date. */
	async updateOffers(deal) {
		const named = (o) => o.deal?.settlement?.hash === deal.hash && o.deal.settlement.network === deal.network;
		if (!(await this.market()).offers.some(named)) return;
		await this.market((m) => m.offers.filter(named).forEach((o) => (o.deal.settlement = settled(o, deal))));
	}
	/** What earlier reads of a payment found, for the next read to build on. */
	async knownDeal(hash, chainId) {
		const d = (await this.ctx.storage.get('deals'))?.[keyOf(chainId, hash)];
		return d ? { known: d.events, last: d.last } : {};
	}

	/** Shows a deal and keeps reading the escrow until nothing can change or it goes quiet. */
	async showDeal(deal, linked) {
		const deals = (await this.ctx.storage.get('deals')) ?? {};
		const key = keyOf(deal.chain_id, deal.hash);
		deals[key] = { network: deal.network === 'Base' ? 'base' : 'base-sepolia', offer: linked?.id ?? deals[key]?.offer ?? null, next: deal.next_block, events: deal.events, last: deal, changed: Date.now() };
		await this.ctx.storage.put('deals', deals);
		await this.updateOffers(deal);
		const event = { type: 'deal', ...deal, offer: deals[key].offer };
		await this.ctx.storage.put('last', event);
		this.send(event);
		if (!finished(deal)) await this.ctx.storage.setAlarm(Date.now() + DEAL_POLL_MS);
	}

	async alarm() {
		const deals = (await this.ctx.storage.get('deals')) ?? {};
		let again = false;
		for (const [key, d] of Object.entries(deals)) {
			if (finished(d.last) || Date.now() - d.changed > DEAL_QUIET_MS) continue;
			try {
				const next = await readDeal({ network: d.network, hash: d.last.hash, fromBlock: d.next, known: d.events, last: d.last });
				const moved = ['held', 'paid_out', 'returned', 'status'].some((k) => next[k] !== d.last[k]) || next.events.length !== d.events.length;
				// Deals may have been shown while Base answered, so change only this one.
				const stored = (await this.ctx.storage.get('deals')) ?? {};
				if (stored[key]?.next !== d.next || stored[key].changed !== d.changed) {
					again = true; // This one was shown again, with a read of its own.
					continue;
				}
				stored[key] = { ...d, next: next.next_block, events: next.events, last: next, changed: moved ? Date.now() : d.changed };
				await this.ctx.storage.put('deals', stored);
				if (moved) {
					await this.updateOffers(next);
					const event = { type: 'deal', ...next, offer: d.offer };
					const last = await this.ctx.storage.get('last');
					if (last?.type === 'deal' && last.hash === next.hash && last.chain_id === next.chain_id) await this.ctx.storage.put('last', event);
					this.send(event);
				}
				if (!finished(next)) again = true;
			} catch (err) {
				if (!(err instanceof ToolError)) throw err;
				again = true; // Base did not answer this time; ask again next round.
			}
		}
		if (again) await this.ctx.storage.setAlarm(Date.now() + DEAL_POLL_MS);
	}
	/** One question at a time: a second one would take the first off the screen unanswered. */
	async askApproval(request) {
		const open = await this.ctx.storage.get('open');
		if (open && (await this.ctx.storage.get(`a:${open.id}`)) === 'waiting') throw new ToolError('Another payout is still waiting for an answer on the stage. Ask again once it is approved or declined.');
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
			const { open, last, market, found, deals } = Object.fromEntries(await this.ctx.storage.get(['open', 'last', 'market', 'found', 'deals']));
			if (market?.offers.length) server.send(JSON.stringify({ type: 'board', ...board(market) }));
			if (found && Date.now() - found.at < FOUND_MS) server.send(JSON.stringify({ type: 'found', ...found }));
			else this.ctx.waitUntil(this.discovered('').catch(() => this.send({ type: 'found', query: '', found: [], error: 'x402 discovery did not answer.' })));
			if (open) server.send(JSON.stringify({ type: 'approval', ...open }));
			else if (last) server.send(JSON.stringify(last));
			if (deals && Object.values(deals).some((d) => !finished(d.last))) await this.ctx.storage.setAlarm(Date.now() + DEAL_POLL_MS);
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
		let agent = null;
		let opened = null;
		const sid = request.headers.get('mcp-session-id');
		if (message?.method === 'initialize') {
			opened = await this.openSession(message.params?.clientInfo?.name);
			agent = opened.agent;
		} else if (sid) {
			agent = await this.session(sid);
			// The MCP spec's answer to a session this stage does not know: start a new one.
			if (!agent) return Response.json({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32001, message: 'Session not found. Initialize again.' } }, { status: 404 });
		}
		const reply = await answer(message, this, fetch, agent);
		const headers = opened ? { 'mcp-session-id': opened.sid } : {};
		return reply ? Response.json(reply, { headers }) : new Response(null, { status: 202, headers });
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
		// An answer always gets through: the screen shows its buttons once, and the next request waits for it.
		if (!message || (message.type !== 'decide' && this.busy())) return;
		if (message.type === 'rehearse' || message.type === 'wave') return this.send({ type: message.type });
		if (message.type === 'discover') {
			try {
				await this.discovered('');
			} catch (err) {
				if (!(err instanceof ToolError)) throw err;
				ws.send(JSON.stringify({ type: 'found', query: '', found: [], error: err.message }));
			}
			return;
		}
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
		if (message.type !== 'decide' || typeof message.id !== 'string' || !['approved', 'declined'].includes(message.status)) return;
		const key = `a:${message.id.slice(0, 40)}`;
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
