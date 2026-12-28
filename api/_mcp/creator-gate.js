// The MCP side of "making a 3D model needs an account" (../_lib/creator-account.js).
//
// /api/forge refuses an anonymous creation with HTTP 401, but an MCP tool call
// rides one JSON-RPC request whose transport already succeeded, so a refused
// tool answers with an isError result the model can read and relay instead.
// That result also carries the OpenAI Apps SDK auth hint: a
// `_meta["mcp/www_authenticate"]` challenge naming this server's protected
// resource metadata, which a host such as ChatGPT turns into a "Connect your
// account" prompt that runs OAuth and retries the call. Hosts without that
// support read the text, which names both ways in: OAuth sign-in on the
// connector, or a three.ws API key sent as `Authorization: Bearer <key>`.
//
// Tool descriptors declare the same requirement up front with
// `securitySchemes` (the Apps SDK field): oauth2 on the tools that create or
// rig a model, noauth on the reads that stay open (job status, viewers, search).

import { env } from '../_lib/env.js';
import { API_KEYS_URL, SIGN_IN_REQUIRED, forwardCreatorAuth, platformAuthHeaders } from '../_lib/creator-account.js';
import { territoryRelayHeaders } from '../_lib/forge-territory.js';
import { mcpResourceFor, protectedResourceMetadataUrl } from '../_lib/mcp-resources.js';
import { connectPageUrl, oauthServerUrl, signInSteps, signedOutGuidance } from '../_mcp-studio/connect-page.js';

// The scope a connector asks for to make models. The consent screen lets a
// person untick it ("Create and update avatars") and connect read-only, so an
// OAuth token without it is refused by the studio tools that create something
// (writeScopeMissing below). API keys carry their own scope presets
// (../_lib/key-scopes.js) and are not checked here.
export const CREATOR_SCOPES = Object.freeze(['avatars:write']);
const WRITE_SCOPE = CREATOR_SCOPES[0];

/**
 * True when a signed-in OAuth principal was granted read-only access, so a tool
 * that creates or changes something must not run for it.
 * @param {{ source?: string, scope?: string } | null} account
 */
export function writeScopeMissing(account) {
	if (!account?.userId || account.source !== 'oauth') return false;
	return !String(account.scope || '').split(/\s+/).includes(WRITE_SCOPE);
}

export const CREATOR_SECURITY_SCHEMES = Object.freeze([Object.freeze({ type: 'oauth2', scopes: CREATOR_SCOPES })]);
export const OPEN_SECURITY_SCHEMES = Object.freeze([Object.freeze({ type: 'noauth' })]);

// The studio surfaces start OAuth off `?auth=oauth` on the connector URL
// (api/_mcp-studio/handler.js). The other hosted servers challenge on their own.
const SIGN_IN_PARAM_PATHS = new Set(['/api/mcp-studio', '/api/mcp-chatgpt', '/api/mcp-grok', '/api/mcp-studio/teams']);

function quote(s) {
	return `"${String(s).replace(/[\\"]/g, '\\$&')}"`;
}

function pathOf(req, resourcePath) {
	if (resourcePath) return resourcePath;
	try {
		return new URL(req?.url || '/', 'http://localhost').pathname;
	} catch {
		return '/';
	}
}

/**
 * The WWW-Authenticate value for a tool refused for want of an account: the
 * RFC 9728 challenge this server's 401 sends, plus the RFC 6750 error fields
 * the Apps SDK example carries.
 */
export function creatorChallenge(req, { resourcePath, action = 'make a 3D model' } = {}) {
	const resource = mcpResourceFor(pathOf(req, resourcePath));
	return [
		`Bearer resource_metadata=${quote(protectedResourceMetadataUrl(resource))}`,
		`resource=${quote(resource)}`,
		'error="insufficient_scope"',
		`error_description=${quote(`Sign in to three.ws to ${action}`)}`,
	].join(', ');
}

/**
 * The tool result an MCP server answers an anonymous creation call with.
 * @param {object} req the MCP HTTP request (its path picks the resource)
 * @param {{ action?: string, resourcePath?: string }} [opts]
 */
export function signInToolResult(req, { action = 'make a 3D model', resourcePath } = {}) {
	const origin = env.APP_ORIGIN;
	const path = pathOf(req, resourcePath);
	const apiKeysUrl = `${origin}${API_KEYS_URL}`;
	// A studio path sends people to its connect page (`?connect`), never to the
	// `?auth=oauth` connector URL, which a browser gets as a 405 JSON body.
	const studio = SIGN_IN_PARAM_PATHS.has(path);
	const signInUrl = studio ? connectPageUrl(path, origin) : null;
	const steps = studio ? signInSteps(path, origin) : null;
	const message =
		`Sign in to ${action}. A three.ws account is free, and this connector is not signed in. ` +
		(studio
			? `Sign-in link for the person (a page with the steps for each app): ${signInUrl}. ${Object.values(steps).join(' ')} ` +
				`The ?auth=oauth address is the connector's server URL, not a page to open in a browser. `
			: `Create an API key at ${apiKeysUrl} and send it as "Authorization: Bearer <key>", or sign in to this server with OAuth. `) +
		signedOutGuidance().join(' ');
	return {
		content: [{ type: 'text', text: message }],
		structuredContent: {
			error: true,
			status: SIGN_IN_REQUIRED,
			reason: SIGN_IN_REQUIRED,
			message,
			api_keys_url: apiKeysUrl,
			...(studio ? { sign_in_url: signInUrl, server_url: oauthServerUrl(path, origin), sign_in_steps: steps } : {}),
		},
		isError: true,
		_meta: { 'mcp/www_authenticate': [creatorChallenge(req, { resourcePath: path, action })] },
	};
}

/**
 * The tool result for a signed-in caller whose OAuth grant is read-only. The
 * challenge names the missing scope (RFC 6750 §3.1), so a host that supports
 * step-up re-runs consent for it; the text tells everyone else how.
 * @param {object} req the MCP HTTP request (its path picks the resource)
 * @param {{ action?: string, resourcePath?: string }} [opts]
 */
export function writeScopeToolResult(req, { action = 'make a 3D model', resourcePath } = {}) {
	const origin = env.APP_ORIGIN;
	const path = pathOf(req, resourcePath);
	const resource = mcpResourceFor(path);
	const reconnectUrl = SIGN_IN_PARAM_PATHS.has(path) ? connectPageUrl(path, origin) : null;
	const message =
		`This connector has read-only access to your three.ws account, so it cannot ${action}. ` +
		`To allow it, reconnect and keep "Create and update avatars" ticked on the three.ws consent screen` +
		(reconnectUrl ? ` (steps: ${reconnectUrl}).` : '.') +
		` You can review or revoke connected apps at ${origin}/dashboard/settings#connected-apps.`;
	return {
		content: [{ type: 'text', text: message }],
		structuredContent: {
			error: true,
			status: 'insufficient_scope',
			reason: 'insufficient_scope',
			required_scope: WRITE_SCOPE,
			message,
			...(reconnectUrl ? { sign_in_url: reconnectUrl } : {}),
		},
		isError: true,
		_meta: {
			'mcp/www_authenticate': [
				[
					`Bearer resource_metadata=${quote(protectedResourceMetadataUrl(resource))}`,
					`resource=${quote(resource)}`,
					'error="insufficient_scope"',
					`scope=${quote(WRITE_SCOPE)}`,
					`error_description=${quote(`Grant "Create and update avatars" to ${action}`)}`,
				].join(', '),
			],
		},
	};
}

/**
 * The credential an MCP server forwards to the forge for a signed-in caller.
 * The caller's OAuth token is bound to the MCP audience, which the forge does
 * not accept, so the server vouches for the account it already verified: the
 * platform secret plus `x-forge-on-behalf-user`, which makes the model that
 * account's own (born unlisted). Without the platform secret (a local server
 * with no CRON_SECRET) the caller's own bearer goes instead, which the forge
 * accepts when it is a three.ws API key.
 * @param {{ userId?: string } | null} account the verified MCP principal
 * @param {object} req the MCP HTTP request
 */
export function creatorForgeAuth(account, req) {
	const platform = platformAuthHeaders({ userId: account?.userId ?? null });
	if (platform['x-forge-on-behalf-user']) {
		// Which server the person used, so a refusal's log line can name it.
		return { ...platform, 'x-forge-surface': pathOf(req), ...territoryRelayHeaders(req) };
	}
	return forwardCreatorAuth(req);
}
