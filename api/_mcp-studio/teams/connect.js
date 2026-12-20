// How a person connects and signs in to three.ws 3D Studio for teams.
//
// The `?auth=oauth` URL is a connector setting, not a page: a browser that
// opens it gets the MCP endpoint, which only takes POSTed JSON-RPC. Users kept
// being sent there by the sign-in tool result, so this module gives them a real
// page instead and keeps the steps in one place:
//
//   - connectPageUrl()      the human page: the MCP URL with `?connect`
//   - wantsConnectPage(req) true for a browser GET (Accept has text/html and not
//                           text/event-stream) or any GET with `?connect`
//                           that is not an SSE request; an MCP client's GET
//                           (text/event-stream, or `*/*` with no `?connect`)
//                           still gets the 405 it always got
//   - sendConnectPage(res)  the small "How to connect" page
//   - signInResult / writeScopeResult  the tool results that point at the page

import { env } from '../../_lib/env.js';
import { CONNECT_PARAM, esc, renderPage, sendPage, signedOutGuidance, wantsConnectPage } from '../connect-page.js';
import { TEAMS_PATH } from './config.js';

export { CONNECT_PARAM, wantsConnectPage };

export const CONNECTOR_NAME = 'three-ws-3d-studio';
const API_KEYS_PATH = '/dashboard/api';
const CONNECTED_APPS_PATH = '/dashboard/settings#connected-apps';
const DOCS_PATH = '/docs/grok-bot-3d-studio';

function origin() {
	return env.APP_ORIGIN;
}

/** The page a person opens to learn how to connect and sign in. */
export function connectPageUrl(base = origin()) {
	return `${base}${TEAMS_PATH}?${CONNECT_PARAM}`;
}

/** The server URL a client is configured with; anonymous calls answer 401 and start OAuth. */
export function oauthServerUrl(base = origin()) {
	return `${base}${TEAMS_PATH}?auth=oauth`;
}

/** The sign-in steps per client, as short sentences a model can relay. */
export function signInSteps(base = origin()) {
	return {
		grok_bot: `In Grok Bot, open Connect apps, pick ${CONNECTOR_NAME} and choose Sign in, then sign in with a free three.ws account and approve.`,
		claude_code: `In Claude Code, add the server with: claude mcp add --transport http ${CONNECTOR_NAME} "${oauthServerUrl(base)}", then run /mcp, pick ${CONNECTOR_NAME} and choose Authenticate.`,
		other_clients: `In any other MCP client, use the server URL ${oauthServerUrl(base)} with OAuth, or create a key at ${base}${API_KEYS_PATH} (key type "For an AI agent") and send it as "Authorization: Bearer <key>" to ${base}${TEAMS_PATH}.`,
	};
}

/** The "How to connect" page, as HTML. */
export function connectPageHtml(base = origin()) {
	const server = esc(oauthServerUrl(base));
	const plain = esc(`${base}${TEAMS_PATH}`);
	const keys = esc(`${base}${API_KEYS_PATH}`);
	const docs = esc(`${base}${DOCS_PATH}`);
	const apps = esc(`${base}${CONNECTED_APPS_PATH}`);
	const name = esc(CONNECTOR_NAME);
	return renderPage({
		title: 'Connect three.ws 3D Studio',
		lead: 'This address is an MCP server for AI assistants, so there is nothing to sign in to here. Sign in from your assistant instead, with a free three.ws account.',
		body: `<h2 id="grok-bot">Grok Bot (Slack or Microsoft Teams)</h2>
<p>Already added: open <strong>Connect apps</strong>, pick <code>${name}</code> and choose <strong>Sign in</strong>. Sign in with a free three.ws account and approve.</p>
<p>Not added yet:</p>
<ol>
<li>Open <strong>Connect apps</strong> and choose <strong>Add a custom connector</strong>.</li>
<li>Name <code>${name}</code>, type <strong>Remote HTTPS</strong>, server URL <code>${server}</code>, no headers, OAuth Client ID empty.</li>
<li>Sign in with a free three.ws account and approve.</li>
</ol>

<h2 id="claude-code">Claude Code</h2>
<ol>
<li>Run <code>claude mcp add --transport http ${name} "${server}"</code></li>
<li>In Claude Code, run <code>/mcp</code>, pick <code>${name}</code> and choose <strong>Authenticate</strong>. Your browser opens the three.ws sign-in.</li>
</ol>

<h2 id="other-clients">Any other MCP client</h2>
<p>Use the server URL <code>${server}</code> with OAuth 2.1 (dynamic client registration, PKCE). Or create an API key at <a href="${keys}">${keys}</a> (key type <strong>For an AI agent</strong>, which can never spend) and send it as <code>Authorization: Bearer &lt;key&gt;</code> to <code>${plain}</code>.</p>

<p class="note">Full reference: <a href="${docs}">${docs}</a>. Review or remove connected apps at <a href="${apps}">${apps}</a>.</p>`,
	});
}

/** Answer a browser GET with the "How to connect" page. */
export function sendConnectPage(res, base = origin()) {
	sendPage(res, connectPageHtml(base));
}

/**
 * The anonymous tool result, rewritten so it sends the person to the connect
 * page with per-client steps. `base` is the shared studio result
 * (../../_mcp/creator-gate.js signInToolResult); its `_meta` challenge, which a
 * host such as ChatGPT turns into a sign-in prompt, is kept as it is.
 */
export function signInResult(base, { action = 'use three.ws 3D Studio' } = {}) {
	const o = origin();
	const steps = signInSteps(o);
	const page = connectPageUrl(o);
	const message =
		`Sign in to ${action}. A three.ws account is free, and this connector is not signed in yet. ` +
		`Give the user this page with the steps: ${page}. ` +
		`${steps.grok_bot} ${steps.claude_code} ${steps.other_clients} ` +
		`The ?auth=oauth address is the connector's server URL, not a page to open in a browser. ` +
		signedOutGuidance({ catalog: false }).join(' ');
	return {
		...base,
		content: [{ type: 'text', text: message }],
		structuredContent: {
			...(base?.structuredContent || {}),
			error: true,
			status: 'sign_in_required',
			reason: 'sign_in_required',
			message,
			sign_in_url: page,
			api_keys_url: `${o}${API_KEYS_PATH}`,
			server_url: oauthServerUrl(o),
			sign_in_steps: steps,
		},
		isError: true,
	};
}

/** The read-only-grant tool result, rewritten to point at the connect page. */
export function writeScopeResult(base, { action = 'make or change 3D models' } = {}) {
	const o = origin();
	const page = connectPageUrl(o);
	const message =
		`This connector has read-only access to your three.ws account, so it cannot ${action}. ` +
		`To allow it, sign in again and keep "Create and update avatars" ticked on the three.ws consent screen (steps: ${page}). ` +
		`You can review or revoke connected apps at ${o}${CONNECTED_APPS_PATH}.`;
	return {
		...base,
		content: [{ type: 'text', text: message }],
		structuredContent: {
			...(base?.structuredContent || {}),
			error: true,
			status: 'insufficient_scope',
			reason: 'insufficient_scope',
			message,
			sign_in_url: page,
		},
		isError: true,
	};
}
