// The studio token a Grok Voice world session carries (/voice/grok/world).
//
// In world mode the visitor's own browser asks the free studio MCP server
// (/api/mcp-studio) to make models while Grok talks. That server authenticates
// only Bearer tokens, never the site's session cookie, so the session broker
// (api/voice/grok/session.js) mints one here for the signed-in visitor: the
// same HS256 access-token shape OAuth connectors and the Walk extension use
// (authenticateBearer in ./auth.js verifies it), with
//   - audience: the studio's own MCP resource, so no other server accepts it;
//   - scope: avatars:write, the one scope the studio's creator tools check;
//   - client_id: grok-world, which the studio keys the world limits on
//     (3 makes per token, 10 per account per day; api/_mcp-studio/handler.js);
//   - a lifetime of one world session (10 minutes) plus a minute of slack.
// The page sends it only to its own origin's /api/mcp-studio.

import { SignJWT } from 'jose';
import { env } from './env.js';
import { randomToken } from './crypto.js';
import { mcpResourceFor } from './mcp-resources.js';
import { WORLD_CLIENT_ID, WORLD_LIMITS } from '../../src/voice/world-tools.js';

export const GROK_WORLD_CLIENT_ID = WORLD_CLIENT_ID;
export const GROK_WORLD_TOKEN_SCOPE = 'avatars:write';
export const GROK_WORLD_TOKEN_TTL_S = WORLD_LIMITS.sessionMinutes * 60 + 60;
export const GROK_WORLD_STUDIO_PATH = '/api/mcp-studio';

/**
 * @param {{ userId: string, now?: number }} o  now in unix seconds (test seam)
 * @returns {Promise<{ token: string, expires_at: number, scope: string, server: string }>}
 */
export async function mintGrokWorldToken({ userId, now = Math.floor(Date.now() / 1000) }) {
	if (!userId) throw new Error('a world token needs a signed-in user');
	const exp = now + GROK_WORLD_TOKEN_TTL_S;
	const token = await new SignJWT({ scope: GROK_WORLD_TOKEN_SCOPE, client_id: GROK_WORLD_CLIENT_ID, token_use: 'access' })
		.setProtectedHeader({ alg: 'HS256', kid: env.JWT_KID, typ: 'JWT' })
		.setIssuer(env.ISSUER)
		.setSubject(String(userId))
		.setAudience(mcpResourceFor(GROK_WORLD_STUDIO_PATH))
		.setIssuedAt(now)
		.setExpirationTime(exp)
		.setJti(randomToken(16))
		.sign(new TextEncoder().encode(env.JWT_SECRET));
	return { token, expires_at: exp, scope: GROK_WORLD_TOKEN_SCOPE, server: GROK_WORLD_STUDIO_PATH };
}

/** True when a request comes from this deployment's own origin (no Origin header counts: same-origin GETs and server calls). */
export function isFirstPartyRequest(req) {
	const origin = req?.headers?.origin;
	if (!origin) return true;
	try {
		return new URL(origin).origin === new URL(env.APP_ORIGIN).origin;
	} catch {
		return false;
	}
}
