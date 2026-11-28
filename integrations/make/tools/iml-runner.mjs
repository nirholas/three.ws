// A small executor for the Make IML subset integrations/make/app.mjs uses, so
// tests can run each module the way Make's engine runs it: against recorded
// responses (tests/make-app.test.js) or against production
// (tests/make-app-live.test.js).
//
// It implements what Make documents for the communication section: `{{ }}`
// expressions, base merge (baseUrl, headers, error handling, sanitize), the
// array-of-requests form with temp, condition / default, repeat, valid,
// iterate (plain or { container, condition }), limit, pagination, the status
// keyed error object, connection tests, webhook attach/detach and RPCs.
//
// Expressions are deliberately narrow. Only the operators Make documents
// (== != && || ! and literals) and the functions below are accepted; anything
// else, like === or an unknown function, throws, so a module that would fail
// on Make fails here first.

const FUNCTIONS = {
	ifempty: (value, fallback) => (isEmpty(value) ? fallback : value),
	if: (cond, yes, no) => (cond ? yes : no),
	encodeURL: (value) => encodeURIComponent(value == null ? '' : String(value)),
	toCollection: (array, keyName, valueName) => {
		if (!Array.isArray(array)) return undefined;
		const out = {};
		for (const entry of array) if (entry && entry[keyName] != null && entry[keyName] !== '') out[entry[keyName]] = entry[valueName];
		return out;
	},
	omit: (object, ...keys) => {
		if (!object || typeof object !== 'object') return object;
		const out = { ...object };
		for (const k of keys) delete out[k];
		return out;
	},
	length: (value) => (value == null ? 0 : value.length),
	substring: (text, start, end) => String(text ?? '').substring(start, end),
	contains: (haystack, needle) => (Array.isArray(haystack) || typeof haystack === 'string' ? haystack.includes(needle) : false),
};

/** Function names the runner implements; the review check rejects any other. */
export const IML_FUNCTIONS = Object.freeze(Object.keys(FUNCTIONS));

export class MakeError extends Error {
	constructor(type, message, { statusCode = null } = {}) {
		super(message);
		this.name = type;
		this.type = type;
		this.statusCode = statusCode;
	}
}

function isEmpty(value) {
	return value == null || value === '' || (Array.isArray(value) && value.length === 0);
}

// Operators Make's IML does not have. Checked outside string literals.
const FORBIDDEN = [/===/, /!==/, /\?\./, /=>/, /\bnew\b/, /\bfunction\b/, /\bthis\b/, /`/, /(^|[^=!<>])=($|[^=])/];

function stripStrings(src) {
	return src.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''");
}

/** Validate an IML expression body and translate it to JS with safe member access. */
export function compileExpression(expr) {
	const bare = stripStrings(expr);
	for (const re of FORBIDDEN) if (re.test(bare)) throw new Error(`IML expression uses an unsupported operator: {{${expr}}}`);
	// Rewrite member access to optional chaining outside string literals, so a
	// missing intermediate yields undefined the way IML does.
	let out = '';
	let i = 0;
	while (i < expr.length) {
		const ch = expr[i];
		if (ch === "'" || ch === '"') {
			let j = i + 1;
			while (j < expr.length && expr[j] !== ch) j += expr[j] === '\\' ? 2 : 1;
			out += expr.slice(i, j + 1);
			i = j + 1;
			continue;
		}
		// IML's if() collides with the JS keyword, so it is called as __if().
		if (expr.startsWith('if', i) && !/[\w$.]/.test(expr[i - 1] || '') && /^\s*\(/.test(expr.slice(i + 2))) {
			out += '__if';
			i += 2;
			continue;
		}
		if (ch === '.' && /[\w\])]/.test(expr[i - 1] || '') && /[A-Za-z_$]/.test(expr[i + 1] || '')) {
			out += '?.';
			i += 1;
			continue;
		}
		out += ch;
		i += 1;
	}
	return out;
}

function evalExpression(expr, scope) {
	const js = compileExpression(expr.trim());
	const proxy = new Proxy(
		{},
		{
			has: (_, key) => typeof key === 'string' && key !== 'undefined',
			get: (_, key) => {
				if (typeof key !== 'string') return undefined;
				if (key in scope) return scope[key];
				if (key === '__if') return FUNCTIONS.if;
				if (Object.hasOwn(FUNCTIONS, key)) return FUNCTIONS[key];
				if (key === 'null') return null;
				return undefined;
			},
		},
	);
	// eslint-disable-next-line no-new-func
	const fn = new Function('__scope', `with (__scope) { return (${js}); }`);
	try {
		return fn(proxy);
	} catch (err) {
		throw new Error(`IML evaluation failed for {{${expr}}}: ${err.message}`);
	}
}

/** Evaluate an IML value (string, object or array) the way Make does. */
export function evaluate(value, scope) {
	if (typeof value === 'string') {
		const whole = value.match(/^\{\{([\s\S]*)\}\}$/);
		if (whole && !whole[1].includes('}}')) return evalExpression(whole[1], scope);
		if (!value.includes('{{')) return value;
		return value.replace(/\{\{([\s\S]*?)\}\}/g, (_, expr) => {
			const v = evalExpression(expr, scope);
			if (v == null) return '';
			return typeof v === 'object' ? JSON.stringify(v) : String(v);
		});
	}
	if (Array.isArray(value)) return value.map((v) => evaluate(v, scope));
	if (value && typeof value === 'object') {
		const out = {};
		for (const [k, v] of Object.entries(value)) {
			const r = evaluate(v, scope);
			if (r !== undefined) out[k] = r;
		}
		return out;
	}
	return value;
}

/** Every `{{ }}` expression inside a section, for static checks. */
export function collectExpressions(value, out = []) {
	if (typeof value === 'string') for (const m of value.matchAll(/\{\{([\s\S]*?)\}\}/g)) out.push(m[1]);
	else if (Array.isArray(value)) value.forEach((v) => collectExpressions(v, out));
	else if (value && typeof value === 'object') Object.values(value).forEach((v) => collectExpressions(v, out));
	return out;
}

function sanitizeHeaders(headers, sanitize) {
	const out = { ...headers };
	for (const path of sanitize || []) {
		const m = path.match(/^request\.headers\.(.+)$/);
		if (m && out[m[1]] != null) out[m[1]] = '[sanitized]';
	}
	return out;
}

/**
 * Run a Make app against a real or recorded HTTP layer.
 * @param {object} def the app definition (integrations/make/app.mjs default export)
 * @param {object} opts
 * @param {(req: {url, method, headers, body}) => Promise<{status, headers, body}>} opts.http
 * @param {object} opts.connection connection data, e.g. { apiKey }
 * @param {number} [opts.delayScale=1] multiply repeat delays (0 in recorded tests)
 */
export function createRunner(def, { http, connection, delayScale = 1 }) {
	const log = [];

	async function perform(request, scope, { useBase = true } = {}) {
		const base = useBase ? def.base : {};
		const url0 = evaluate(request.url, scope);
		const url = /^https?:\/\//.test(url0) ? url0 : `${base.baseUrl || ''}${url0}`;
		const headers = { ...evaluate(base.headers || {}, scope), ...evaluate(request.headers || {}, scope) };
		const qs = evaluate(request.qs || {}, scope) || {};
		const method = evaluate(request.method || 'GET', scope).toUpperCase();
		let body = request.body === undefined ? undefined : evaluate(request.body, scope);
		const u = new URL(url);
		for (const [k, v] of Object.entries(qs)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
		if (body !== undefined && request.type !== 'text') {
			body = JSON.stringify(body);
			headers['content-type'] ??= 'application/json';
		} else if (body !== undefined && typeof body !== 'string') {
			body = JSON.stringify(body);
		}
		const sanitize = [...(base.log?.sanitize || []), ...(request.log?.sanitize || [])];
		log.push({ method, url: u.toString(), headers: sanitizeHeaders(headers, sanitize) });
		const res = await http({ url: u.toString(), method, headers, body: method === 'GET' || method === 'DELETE' ? undefined : body });
		const responseScope = { ...scope, body: res.body, headers: res.headers || {}, statusCode: res.status };
		const errorSpec = { ...(base.response?.error || {}), ...(request.response?.error || {}) };
		if (res.status >= 400) {
			const specific = errorSpec[res.status] || errorSpec[String(res.status)] || {};
			const type = specific.type || errorSpec.type || 'RuntimeError';
			const message = evaluate(specific.message || errorSpec.message || `[${res.status}] request failed`, responseScope);
			throw new MakeError(type, message, { statusCode: res.status });
		}
		const valid = request.response?.valid;
		if (valid !== undefined) {
			const spec = typeof valid === 'object' ? valid : { condition: valid };
			if (!evaluate(spec.condition, responseScope)) {
				throw new MakeError(spec.type || 'RuntimeError', evaluate(spec.message || errorSpec.message || 'invalid response', responseScope), {
					statusCode: res.status,
				});
			}
		}
		return responseScope;
	}

	// One request in a module's communication, with repeat, iterate, limit,
	// pagination. Returns { outputs, temp } where outputs is an array of bundles.
	async function runRequest(request, scope0) {
		let scope = { ...scope0 };
		const cond = request.condition;
		if (cond !== undefined) {
			const spec = typeof cond === 'object' ? cond : { condition: cond };
			if (!evaluate(spec.condition, scope)) {
				return { skipped: true, outputs: spec.default !== undefined ? [evaluate(spec.default, scope)] : [], temp: scope.temp };
			}
		}
		const responseSpec = request.response || {};
		const outputs = [];
		const limit = responseSpec.limit !== undefined ? Number(evaluate(responseSpec.limit, scope)) : Infinity;
		let page = request;
		for (let pageNo = 0; ; pageNo += 1) {
			let attempts = 0;
			let rs;
			for (;;) {
				rs = await perform(page, scope);
				if (responseSpec.temp) rs.temp = { ...(scope.temp || {}), ...evaluate(responseSpec.temp, rs) };
				scope = { ...scope, temp: rs.temp };
				attempts += 1;
				if (!request.repeat || attempts >= request.repeat.limit || !evaluate(request.repeat.condition, { ...rs, temp: scope.temp })) break;
				await new Promise((r) => setTimeout(r, request.repeat.delay * delayScale));
			}
			if (responseSpec.iterate !== undefined) {
				const it = responseSpec.iterate;
				const container = evaluate(typeof it === 'object' ? it.container : it, rs) || [];
				for (const item of container) {
					const itemScope = { ...rs, item };
					if (typeof it === 'object' && it.condition && !evaluate(it.condition, itemScope)) continue;
					outputs.push(responseSpec.output !== undefined ? evaluate(responseSpec.output, itemScope) : item);
					if (outputs.length >= limit) return { outputs, temp: scope.temp };
				}
			} else if (responseSpec.output !== undefined) {
				outputs.push(evaluate(responseSpec.output, rs));
			}
			const pg = request.pagination;
			if (!pg || !evaluate(pg.condition, rs)) break;
			const nextQs = evaluate(pg.qs || {}, rs);
			page = { ...request, qs: { ...(request.qs || {}), ...nextQs } };
			if (pageNo > 50) throw new Error('pagination did not terminate');
		}
		return { outputs, temp: scope.temp };
	}

	async function runCommunication(api, scope) {
		const requests = Array.isArray(api) ? api : [api];
		let temp = scope.temp || {};
		let outputs = [];
		for (const request of requests) {
			const r = await runRequest(request, { ...scope, temp });
			temp = r.temp || temp;
			if (r.outputs.length || !r.skipped) outputs = r.outputs;
		}
		return outputs;
	}

	return {
		log,
		/** Run a module; returns the array of output bundles. */
		async module(name, parameters = {}) {
			const mod = def.modules.find((m) => m.name === name);
			if (!mod) throw new Error(`no module ${name}`);
			return runCommunication(mod.api, { parameters, connection, temp: {} });
		},
		/** Run an RPC; returns its [{label, value}] options. */
		async rpc(name, parameters = {}) {
			const rpc = def.rpcs.find((r) => r.name === name);
			if (!rpc) throw new Error(`no rpc ${name}`);
			return runCommunication(rpc.api, { parameters, connection, temp: {} });
		},
		/** Verify the connection the way Make does when a user saves it. */
		async connectionTest(parameters) {
			const rs = await perform(def.connection.api, { parameters, temp: {} }, { useBase: false });
			const resp = def.connection.api.response || {};
			return { uid: evaluate(resp.uid, rs), metadata: evaluate(resp.metadata, rs) };
		},
		/** Attach the webhook to a hook URL; returns the stored webhook data. */
		async attach(parameters, hookUrl) {
			const rs = await perform(def.webhook.attach, { parameters, connection, webhook: { url: hookUrl }, temp: {} });
			return evaluate(def.webhook.attach.response?.data || {}, rs);
		},
		/** Detach a webhook given the data attach stored. */
		async detach(webhookData) {
			await perform(def.webhook.detach, { connection, webhook: webhookData, temp: {} });
		},
		/** What the instant trigger outputs for one delivered webhook body. */
		trigger(name, deliveredBody) {
			const mod = def.modules.find((m) => m.name === name);
			const payload = evaluate(def.webhook.api.output, { body: deliveredBody });
			return evaluate(mod.api.output, { payload });
		},
	};
}

/** An http implementation over fetch, for live runs. */
export async function fetchHttp({ url, method, headers, body }) {
	const res = await fetch(url, { method, headers, body });
	const text = await res.text();
	let parsed = text;
	if (/json/i.test(res.headers.get('content-type') || '')) {
		try {
			parsed = JSON.parse(text);
		} catch {
			parsed = text;
		}
	}
	return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: parsed };
}
