// The human page behind every 3D Studio sign-in link.
//
// A studio connector URL (`/api/mcp-studio`, `/api/mcp-grok`, `/api/mcp-chatgpt`,
// `/api/mcp-studio/teams`, each with or without `?auth=oauth`) is an MCP
// endpoint that only takes POSTed JSON-RPC, so a person who opened one in a
// browser used to get a 405 JSON body. A browser GET (Accept has text/html and
// not text/event-stream) or any non-SSE GET with `?connect` gets a short
// "Connect three.ws to your AI app" page instead; an MCP client's GET
// (text/event-stream, or `*/*` with no `?connect`) and HEAD keep the 405. POST,
// the 401 on `?auth=oauth` and the RFC 9728 / RFC 8414 discovery documents are
// untouched.
//
// The sign-in tool result (../_mcp/creator-gate.js signInToolResult) points at
// `<path>?connect` and names the `?auth=oauth` connector URL as `server_url`.

import { env } from '../_lib/env.js';

export const CONNECT_PARAM = 'connect';
export const API_KEYS_PATH = '/dashboard/api';
export const CONNECTED_APPS_PATH = '/dashboard/settings#connected-apps';

// The studio surfaces with a connect page, by path. `name` is the connector name
// the docs use for that URL; `docs` is the page with the full reference.
const SURFACES = Object.freeze({
	'/api/mcp-studio': Object.freeze({ name: 'three-ws-studio', label: '3D Studio', docs: '/docs/mcp-studio' }),
	'/api/mcp-grok': Object.freeze({ name: 'three-ws-grok', label: '3D Studio for Grok', docs: '/docs/grok' }),
	'/api/mcp-chatgpt': Object.freeze({ name: 'three-ws-studio', label: '3D Studio for ChatGPT', docs: '/chatgpt' }),
});

export const CONNECT_PAGE_PATHS = Object.freeze(Object.keys(SURFACES));

function origin() {
	return env.APP_ORIGIN;
}

/** Does this path serve the studio connect page? (Teams has its own: ./teams/connect.js.) */
export function hasConnectPage(path) {
	return Object.hasOwn(SURFACES, path);
}

/** The page a person opens to learn how to connect and sign in. */
export function connectPageUrl(path, base = origin()) {
	return `${base}${path}?${CONNECT_PARAM}`;
}

/** The connector URL that answers an anonymous client 401 and so starts OAuth. */
export function oauthServerUrl(path, base = origin()) {
	return `${base}${path}?auth=oauth`;
}

/** The sign-in steps per client for one studio path, as sentences a model can relay. */
export function signInSteps(path, base = origin()) {
	const s = SURFACES[path] || SURFACES['/api/mcp-studio'];
	const server = oauthServerUrl(path, base);
	const steps = {
		claude_code: `In Claude Code: claude mcp add --transport http ${s.name} "${server}", then run /mcp, pick ${s.name} and choose Authenticate.`,
		cursor_and_others: `In Cursor, Claude Desktop or any other MCP client, use the server URL ${server} and sign in when the client asks, or create a key at ${base}${API_KEYS_PATH} (key type "For an AI agent") and send it as "Authorization: Bearer <key>" to ${base}${path}.`,
	};
	if (path === '/api/mcp-grok') {
		return {
			grok: `In Grok Bot, open Connect apps and add a custom connector with the server URL ${server}, then sign in with a free three.ws account. On the xAI API, send a connector key from ${base}${API_KEYS_PATH} as the authorization of the remote MCP tool.`,
			...steps,
		};
	}
	return steps;
}

function hasConnectParam(url) {
	try {
		return new URL(url || '/', 'http://localhost').searchParams.has(CONNECT_PARAM);
	} catch {
		return false;
	}
}

/**
 * True when a GET should get the connect page instead of the 405. An MCP
 * Streamable HTTP client opens its SSE stream with a GET that accepts
 * text/event-stream; that, and a bare `Accept: *\/*` GET on the server URL,
 * keep the 405.
 */
export function wantsConnectPage(req) {
	if (req?.method !== 'GET') return false;
	const raw = req.headers?.accept;
	const accept = (Array.isArray(raw) ? raw.join(',') : String(raw || '')).toLowerCase();
	if (accept.includes('text/event-stream')) return false;
	if (accept.includes('text/html')) return true;
	return hasConnectParam(req.url);
}

export function esc(s) {
	return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const PAGE_CSS = `:root{--bg:#fff;--fg:#1a1a1a;--muted:#5b5b5b;--line:#e3e3e3;--code:#f4f4f4;--link:#0b57d0}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--fg:#ededed;--muted:#a8a8a8;--line:#2c2c2c;--code:#1e1e1e;--link:#8ab4f8}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:32px 16px 48px}
h1{font-size:1.6rem;margin:0 0 8px}
h2{font-size:1.15rem;margin:28px 0 8px;padding-top:20px;border-top:1px solid var(--line)}
p,li{color:var(--fg)}
.lead{color:var(--muted);margin:0 0 8px}
code{background:var(--code);border:1px solid var(--line);border-radius:4px;padding:1px 5px;font-size:.92em;overflow-wrap:anywhere}
pre{background:var(--code);border:1px solid var(--line);border-radius:6px;padding:10px 12px;overflow-x:auto}
pre code{background:none;border:0;padding:0}
a{color:var(--link)}
ol,ul{padding-left:22px}
.note{color:var(--muted);font-size:.93rem}`;

/**
 * A small self-contained HTML page (no scripts, inline CSS only).
 * @param {{ title: string, lead: string, body: string }} page  `lead` is plain
 *   text, `body` is trusted HTML built by the caller with esc().
 */
export function renderPage({ title, lead, body }) {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title)}</title>
<style>
${PAGE_CSS}
</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p class="lead">${esc(lead)}</p>
${body}
</main>
</body>
</html>
`;
}

/** Answer a browser GET with an HTML page built by renderPage. */
export function sendPage(res, html) {
	res.statusCode = 200;
	res.setHeader('content-type', 'text/html; charset=utf-8');
	res.setHeader('cache-control', 'no-store');
	res.setHeader('vary', 'Accept');
	res.setHeader('x-content-type-options', 'nosniff');
	res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
	res.end(html);
}

/** The "Connect three.ws to your AI app" page for one studio path. */
export function connectPageHtml(path, base = origin()) {
	const s = SURFACES[path] || SURFACES['/api/mcp-studio'];
	const server = esc(oauthServerUrl(path, base));
	const plain = esc(`${base}${path}`);
	const keys = esc(`${base}${API_KEYS_PATH}`);
	const docs = esc(`${base}${s.docs}`);
	const apps = esc(`${base}${CONNECTED_APPS_PATH}`);
	const catalog = esc(`${base}/objects`);
	const name = esc(s.name);
	const grok =
		path === '/api/mcp-grok'
			? `
<h2 id="grok">Grok</h2>
<p><strong>Grok Bot:</strong> open <strong>Connect apps</strong>, choose <strong>Add a custom connector</strong>, type <strong>Remote HTTPS</strong>, server URL <code>${server}</code>, no headers. Then sign in with a free three.ws account and approve.</p>
<p><strong>xAI API (remote MCP tool):</strong> set <code>server_url</code> to <code>${plain}</code> and send a connector key (below) as its authorization.</p>
`
			: '';
	const body = `<p>Generating, rigging or rendering a model needs a free three.ws account. Searching the ready-made catalog and reading the docs work without one.</p>
${grok}
<h2 id="claude-code">Claude Code</h2>
<pre><code>claude mcp add --transport http ${name} "${server}"</code></pre>
<p>Then run <code>/mcp</code> in Claude Code, pick <code>${name}</code> and choose <strong>Authenticate</strong>. Your browser opens the three.ws sign-in.</p>

<h2 id="claude-desktop">Claude Desktop and claude.ai</h2>
<p>Settings, <strong>Connectors</strong>, <strong>Add custom connector</strong>, paste <code>${server}</code>, then choose <strong>Connect</strong> and sign in.</p>

<h2 id="cursor">Cursor</h2>
<p>Add this to <code>~/.cursor/mcp.json</code>, then open Cursor Settings, MCP, and choose <strong>Login</strong> next to <code>${name}</code>:</p>
<pre><code>{ "mcpServers": { "${name}": { "url": "${server}" } } }</code></pre>

<h2 id="api-key">Any other MCP client: a connector key</h2>
<ol>
<li>Sign in or create a free account at <a href="${keys}">${keys}</a>.</li>
<li>Choose <strong>New key</strong>, key type <strong>For an AI agent</strong> (it can never spend), and copy the key it shows once.</li>
<li>Use the server URL <code>${plain}</code> and send the key as <code>Authorization: Bearer &lt;key&gt;</code>.</li>
</ol>
<p>Clients that support OAuth 2.1 (dynamic client registration, PKCE) can use <code>${server}</code> instead and sign in in the browser.</p>

<p class="note">While you are not signed in, your assistant can still find ready-made models in the free catalog (browse it at <a href="${catalog}">${catalog}</a>). Full reference: <a href="${docs}">${docs}</a>. Review or remove connected apps at <a href="${apps}">${apps}</a>.</p>`;
	return renderPage({
		title: 'Connect three.ws to your AI app',
		lead: `This address is the three.ws ${s.label} MCP server for AI assistants, so there is nothing to sign in to on this page. Add it to your assistant and sign in there with a free three.ws account.`,
		body,
	});
}

/** Answer a browser GET on a studio path with its connect page. */
export function sendConnectPage(res, path, base = origin()) {
	sendPage(res, connectPageHtml(path, base));
}

// What a model should do when a tool says sign_in_required. Newcomer tests
// (Claude Code and Grok as clients, 2026-12-20) showed agents spending minutes
// and dollars hand-building a substitute model, claiming an account was
// connected while it was not, and asking for the slowest tier; these sentences
// ride every sign-in result and the server instructions.
const STOP =
	'Stop here: no model was made, because this connector is not signed in. Reply to the person now with the sign-in ' +
	'link and what it unlocks (a free three.ws account lets this connector generate, rig and render 3D models for them), ' +
	'then let them choose what happens next: sign in so you can try again, a ready-made model from the catalog, or something else.';
const CATALOG_MEANWHILE = 'Meanwhile offer the free ready-made catalog: search_catalog searches about 1,300 ready-made props, rigged characters and motion clips that need no account.';
const NO_SUBSTITUTE =
	'Do not build a stand-in yourself (a script, OpenSCAD, primitives, a web page or another tool) unless they pick it: ' +
	'it is a different and much rougher thing than a three.ws model and spends their time and money, so offer it in one ' +
	'sentence and build it only after they say yes.';
const NOT_CONNECTED = 'Do not say an account is connected until a call succeeds signed in.';
const DRAFT_FIRST = 'Once they are signed in, use the free "draft" quality tier unless they ask for more detail.';

/** The sentences a sign-in result carries; `catalog` is false on a server with no catalog tools. */
export function signedOutGuidance({ catalog = true } = {}) {
	return [STOP, ...(catalog ? [CATALOG_MEANWHILE] : []), NO_SUBSTITUTE, NOT_CONNECTED, DRAFT_FIRST, IP_POLICY];
}

// The content rule the studio instructions state, so a model cautions before it
// sends a prompt instead of after.
export const IP_POLICY =
	'Make only what the person has the right to use: no copyrighted or trademarked characters, brands or logos ' +
	'(a named character from a game, film, show or cartoon) and no real people. If asked for one, say why and offer an ' +
	'original design in the same spirit instead. The person is responsible for the rights to what they make ' +
	'(https://three.ws/terms), and a rights holder can ask for a copying model to be taken down.';
