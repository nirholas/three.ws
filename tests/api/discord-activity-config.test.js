// GET /api/gateway/discord-activity-config: an Activity that is not wired yet is
// a normal state the page renders, so it answers 200 { configured: false }
// instead of a 503 every visitor's browser logs as a failed request.

import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';

const { default: handler } = await import('../../api/gateway/discord-activity-config.js');

async function get() {
	const server = http.createServer((req, res) => handler(req, res));
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	try {
		const res = await fetch(`http://127.0.0.1:${server.address().port}/api/gateway/discord-activity-config`);
		return { status: res.status, body: await res.json() };
	} finally {
		server.close();
	}
}

const saved = process.env.DISCORD_CLIENT_ID;
afterEach(() => {
	if (saved === undefined) delete process.env.DISCORD_CLIENT_ID;
	else process.env.DISCORD_CLIENT_ID = saved;
});

describe('discord-activity-config', () => {
	it('answers 200 configured:false when no Discord application is wired', async () => {
		delete process.env.DISCORD_CLIENT_ID;
		const got = await get();
		expect(got.status).toBe(200);
		expect(got.body).toEqual({ configured: false });
	});

	it('answers the public client id when it is wired', async () => {
		process.env.DISCORD_CLIENT_ID = '123456789012345678';
		const got = await get();
		expect(got.status).toBe(200);
		expect(got.body).toMatchObject({ configured: true, client_id: '123456789012345678' });
	});
});
