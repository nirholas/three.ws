#!/usr/bin/env node
// Internal live runs of Grok Voice and /voice/grok/world on this machine only
// (docs/ops/grok-internal-testing.md): the real API server (server/index.mjs)
// on a throwaway PGlite database, bound to 127.0.0.1, holding the internal xAI
// key. Never point anything public at it.
//
// It seeds three accounts and writes their session cookies (mode 600) to
// $OUT/sessions.json:
//   admin  internal account: Grok runs on the platform key
//   plain  signed in, no key of its own: Grok is off (503, "add your key")
//   byok   its own xAI key saved through PATCH /api/user/provider-keys
// plus one public avatar (a bundled model served by the dev server), and it
// reads the CC0 catalog's public manifests from production's CDN
// (scripts/lib/catalog-from-public-cdn.mjs) so find_object finds real models.
// The key comes from this process's env and is never printed.
//
//   ( set -a; . ~/.config/xai/env; set +a; OUT=/tmp/grok-world node scripts/grok-world-local-server.mjs )
//   VITE_NO_HMR=1 DEV_API_PROXY=http://127.0.0.1:3391 npx vite --host 127.0.0.1 --port 3392 --strictPort
//   VOICE_SESSION_COOKIE=<admin or byok from sessions.json> node scripts/verify-voice-grok-world.mjs --base http://localhost:3392 --live
//
// Env: PORT (3391), VITE_PORT (3392, for the avatar URL), OUT (required),
// XAI_INTERNAL_KEY (the server's key) and XAI_API_KEY (saved as the byok
// account's own key).

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({
	resolve(specifier, context, next) {
		const m = /^@three-ws\/([^/]+)$/.exec(specifier);
		const pkgDir = m && join(ROOT, 'packages', m[1]);
		if (pkgDir && existsSync(join(pkgDir, 'package.json'))) {
			const main = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).main || './index.js';
			return { url: pathToFileURL(join(pkgDir, main)).href, shortCircuit: true };
		}
		if (specifier === './r2.js' && String(context.parentURL || '').endsWith('/api/_lib/asset-catalog.js')) {
			return { url: new URL('./lib/catalog-from-public-cdn.mjs', import.meta.url).href, shortCircuit: true };
		}
		return next(specifier, context);
	},
});

const PORT = Number(process.env.PORT || 3391);
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = process.env.OUT;
const OWN_KEY = process.env.XAI_API_KEY;
if (!process.env.XAI_INTERNAL_KEY || !OWN_KEY || !OUT) {
	process.stderr.write('need XAI_INTERNAL_KEY, XAI_API_KEY and OUT\n');
	process.exit(2);
}
process.env.PORT = String(PORT);
process.env.DATABASE_URL = 'postgres://isolated.invalid/world-live-run';
process.env.JWT_SECRET ||= randomBytes(32).toString('hex');
// The Vite dev proxy presents this server's own origin; first-party checks (the
// world session's studio token) compare against it, as production compares https://three.ws.
process.env.PUBLIC_APP_ORIGIN = BASE;
// As in production: the studio vouches for a verified world-session account to
// /api/gpt-forge with the platform secret (creatorForgeAuth). Random per run.
process.env.CRON_SECRET = randomBytes(24).toString('hex');
for (const v of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'REDIS_URL', 'KV_REST_API_URL', 'KV_REST_API_TOKEN', 'RESEND_API_KEY', 'POSTHOG_PERSONAL_API_KEY', 'POSTHOG_PROJECT_ID']) {
	delete process.env[v];
}

const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function (...args) {
	if (typeof args[0] === 'number' || /^\d+$/.test(String(args[0]))) {
		const cb = args.find((a) => typeof a === 'function');
		return listen.call(this, Number(args[0]), '127.0.0.1', cb);
	}
	return listen.apply(this, args);
};

const { useIsolatedDb } = await import('./lib/isolated-db.mjs');
const { sql } = await useIsolatedDb();
const { createSession } = await import('../api/_lib/auth.js');

async function seedUser(tag, isAdmin) {
	const [user] = await sql`
		insert into users (email, display_name, username, email_verified, password_hash, is_admin)
		values (${`${tag}@example.invalid`}, ${`World ${tag}`}, ${`world_${tag}`}, true, '$2a$11$isolated.live.check.hash.value', ${isAdmin})
		returning id
	`;
	const session = await createSession({ userId: user.id, userAgent: 'world-live-run', ip: null, recordActivity: false });
	return { id: user.id, session };
}

const admin = await seedUser('admin', true);
const plain = await seedUser('plain', false);
const byok = await seedUser('byok', false);

// A public avatar for /voice/grok/world (the page lists /api/avatars/public).
// The site's own bundled model, served by the Vite dev server; an absolute
// storage_key is handed out as is (publicUrl in api/_lib/r2.js).
const AVATAR_URL = process.env.AVATAR_URL || `http://localhost:${process.env.VITE_PORT || 3392}/avatars/realistic-female.glb`;
await sql`
	insert into avatars (owner_id, slug, name, storage_key, size_bytes, content_type, source, source_meta, visibility, model_category)
	values (${admin.id}, 'world-live-avatar', 'Test avatar', ${AVATAR_URL}, 1, 'model/gltf-binary', 'upload', '{}'::jsonb, 'public', 'avatar')
`;

await import('../server/index.mjs');
for (let i = 0; i < 120; i++) {
	if (await fetch(`${BASE}/api/voice/grok/session`).then((r) => r.status < 500, () => false)) break;
	await new Promise((r) => setTimeout(r, 500));
}

// Save the BYOK account's own key the way the account page does.
const save = await fetch(`${BASE}/api/user/provider-keys`, {
	method: 'PATCH',
	headers: {
		'content-type': 'application/json',
		cookie: `__Host-sid=${byok.session}`,
		origin: BASE,
		'sec-fetch-site': 'same-origin',
		'sec-fetch-mode': 'cors',
		'x-csrf-token': (await (await fetch(`${BASE}/api/csrf-token`, { headers: { cookie: `__Host-sid=${byok.session}` } })).json()).token,
	},
	body: JSON.stringify({ grok: OWN_KEY }),
});
const saveBody = await save.json().catch(() => ({}));
console.log(`[grok-world-local] provider-keys PATCH ${save.status} grok=${JSON.stringify(saveBody?.keys?.grok ?? saveBody?.grok ?? null).slice(0, 40)}`);

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'sessions.json'), JSON.stringify({ base: BASE, admin: admin.session, plain: plain.session, byok: byok.session }), { mode: 0o600 });
console.log(`[grok-world-local] ready on ${BASE}; sessions in ${join(OUT, 'sessions.json')}`);
