// The answer behind a paid reply comes from the embed brain itself
// (api/llm/anthropic.js), not from a second chat stack: the same embed policy,
// origin check, rate limits, quotas, model choice, fallback chain, guardrails,
// safety prompt and owner billing as every embed message. This module runs that
// handler in-process on a copy of the visitor's request and hands back its JSON
// answer, or throws with the handler's own status and code so paidEndpoint
// charges nothing for a reply that did not happen.

import { EventEmitter } from 'node:events';
import embedBrain from '../llm/anthropic.js';
import { env } from './env.js';
import { REPLY_MAX_TOKENS } from './embed-reply.js';

// Request headers the brain reads. Credentials are left behind on purpose: a
// paid reply is paid for, so it never rides the visitor's session or API key.
const FORWARDED_HEADERS = ['origin', 'referer', 'user-agent', 'x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'host', 'accept-language'];

class CapturedResponse extends EventEmitter {
	constructor() {
		super();
		this.statusCode = 200;
		this.headersSent = false;
		this.writableEnded = false;
		this._headers = {};
		this._chunks = [];
		this.done = new Promise((resolve) => {
			this._resolve = resolve;
		});
	}
	setHeader(k, v) {
		this._headers[String(k).toLowerCase()] = v;
	}
	getHeader(k) {
		return this._headers[String(k).toLowerCase()];
	}
	getHeaders() {
		return { ...this._headers };
	}
	hasHeader(k) {
		return String(k).toLowerCase() in this._headers;
	}
	removeHeader(k) {
		delete this._headers[String(k).toLowerCase()];
	}
	writeHead(status, headers) {
		this.statusCode = status;
		if (headers && typeof headers === 'object') for (const [k, v] of Object.entries(headers)) this.setHeader(k, v);
		this.headersSent = true;
		return this;
	}
	flushHeaders() {
		this.headersSent = true;
	}
	write(chunk) {
		this.headersSent = true;
		if (chunk !== undefined && chunk !== null) this._chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
		return true;
	}
	end(chunk) {
		if (this.writableEnded) return this;
		if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') this.write(chunk);
		this.headersSent = true;
		this.writableEnded = true;
		this._resolve();
		this.emit('finish');
		this.emit('close');
		return this;
	}
	get text() {
		return Buffer.concat(this._chunks).toString('utf8');
	}
}

/**
 * Validate and clamp what a visitor sent: an Anthropic Messages body, always
 * answered whole (no stream), with the output capped so the reply price covers
 * it.
 */
export function replyBrainBody(input) {
	if (!input || typeof input !== 'object' || Array.isArray(input)) {
		throw Object.assign(new Error('send a JSON body with a messages array'), { status: 400, code: 'validation_error' });
	}
	const { messages, system, tools, model, temperature } = input;
	if (!Array.isArray(messages) || messages.length === 0 || messages.length > 200) {
		throw Object.assign(new Error('messages must be a non-empty array of at most 200 turns'), { status: 400, code: 'validation_error' });
	}
	const maxTokens = Number(input.max_tokens);
	return {
		messages,
		...(system !== undefined ? { system } : {}),
		...(Array.isArray(tools) && tools.length ? { tools } : {}),
		...(typeof model === 'string' ? { model } : {}),
		...(typeof temperature === 'number' ? { temperature } : {}),
		max_tokens: Number.isInteger(maxTokens) && maxTokens > 0 ? Math.min(maxTokens, REPLY_MAX_TOKENS) : REPLY_MAX_TOKENS,
		stream: false,
	};
}

/**
 * Ask the embed brain for one answer on behalf of a paid request.
 * @param {{ agentId: string, req: import('node:http').IncomingMessage, body: object }} args
 * @returns {Promise<object>} the Anthropic-shape message the brain returned
 */
export async function answerFromEmbedBrain({ agentId, req, body }) {
	const headers = { 'content-type': 'application/json' };
	for (const name of FORWARDED_HEADERS) {
		const v = req.headers?.[name];
		if (v !== undefined) headers[name] = v;
	}
	// A program paying for itself sends no Origin. The payment is its
	// credential, so the brain sees the platform's own origin and no site.
	if (!headers.origin && env.APP_ORIGIN) headers.origin = env.APP_ORIGIN;
	const raw = Buffer.from(JSON.stringify(body));
	const sub = Object.assign(new EventEmitter(), {
		method: 'POST',
		url: `/api/llm/anthropic?agent=${encodeURIComponent(agentId)}`,
		headers,
		query: { agent: agentId },
		rawBody: raw,
		socket: req.socket,
		connection: req.connection,
	});
	const res = new CapturedResponse();
	await Promise.all([embedBrain(sub, res), res.done]);
	let data = null;
	try {
		data = JSON.parse(res.text);
	} catch {
		data = null;
	}
	if (res.statusCode !== 200 || !data || data.error) {
		const status = res.statusCode >= 400 ? res.statusCode : 502;
		throw Object.assign(new Error(data?.error_description || 'the agent could not answer'), {
			status,
			code: data?.error || 'reply_failed',
			expose: true,
		});
	}
	return data;
}
