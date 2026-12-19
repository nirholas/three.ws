#!/usr/bin/env node
// Deploy the uptime probe Worker through the Cloudflare API (no wrangler needed).
//
//   CF_API_TOKEN=... CF_ACCOUNT_ID=... \
//   RESEND_API_KEY=... ALERT_EMAILS=ops@example.org \
//   node workers/uptime-probe/deploy.mjs
//
// Secrets (RESEND_API_KEY, ALERT_EMAILS, TELEGRAM_BOT_TOKEN,
// TELEGRAM_ALERTS_CHAT_ID) are only sent when set in the environment; ones left
// unset keep the value already stored on the Worker. Safe to re-run.
//
// Optional: WORKER_NAME (default three-ws-uptime), TARGETS (default
// https://three.ws/), CRON (default */5 * * * *), EMAIL_FROM.

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
const token = env.CF_API_TOKEN;
const account = env.CF_ACCOUNT_ID;
if (!token || !account) {
	console.error('Set CF_API_TOKEN and CF_ACCOUNT_ID.');
	process.exit(1);
}
const name = env.WORKER_NAME || 'three-ws-uptime';
const targets = env.TARGETS || 'https://three.ws/';
const cron = env.CRON || '*/5 * * * *';
const api = `https://api.cloudflare.com/client/v4/accounts/${account}`;

async function cf(path, init = {}) {
	const res = await fetch(`${api}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers || {}) } });
	const body = await res.json().catch(() => ({}));
	if (!res.ok || body.success === false) {
		throw new Error(`${init.method || 'GET'} ${path}: ${res.status} ${JSON.stringify(body.errors || body).slice(0, 400)}`);
	}
	return body.result;
}

async function kvNamespace(title) {
	const list = await cf(`/storage/kv/namespaces?per_page=100`);
	const found = list.find((n) => n.title === title);
	if (found) return found.id;
	const made = await cf(`/storage/kv/namespaces`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ title }),
	});
	return made.id;
}

const nsId = await kvNamespace(`${name}-state`);
const bindings = [
	{ type: 'kv_namespace', name: 'STATE', namespace_id: nsId },
	{ type: 'plain_text', name: 'TARGETS', text: targets },
];
if (env.EMAIL_FROM) bindings.push({ type: 'plain_text', name: 'EMAIL_FROM', text: env.EMAIL_FROM });
for (const key of ['RESEND_API_KEY', 'ALERT_EMAILS', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_ALERTS_CHAT_ID']) {
	if (env[key]) bindings.push({ type: 'secret_text', name: key, text: env[key] });
}

const source = await readFile(join(dirname(fileURLToPath(import.meta.url)), 'index.js'), 'utf8');
const form = new FormData();
form.append(
	'metadata',
	new Blob([JSON.stringify({ main_module: 'index.js', compatibility_date: '2026-12-01', bindings, keep_bindings: ['secret_text'] })], { type: 'application/json' }),
);
form.append('index.js', new Blob([source], { type: 'application/javascript+module' }), 'index.js');
await cf(`/workers/scripts/${name}`, { method: 'PUT', body: form });

await cf(`/workers/scripts/${name}/schedules`, {
	method: 'PUT',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify([{ cron }]),
});
// No public URL: the probe only runs on its schedule.
await cf(`/workers/scripts/${name}/subdomain`, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ enabled: false }),
});

const secrets = await cf(`/workers/scripts/${name}/secrets`);
console.log(`deployed ${name}: cron "${cron}", targets ${targets}, KV ${nsId}`);
console.log(`secrets on the Worker: ${secrets.map((s) => s.name).join(', ') || 'none'}`);
