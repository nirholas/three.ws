/** Probing: address rules, redirects, HEAD fallback and timeouts, against servers on this machine. */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { guardedLookup, isPublicAddress } from '../src/address.js';
import { probeUrl } from '../src/probe.js';
import { createLimiter } from '../src/pool.js';

/** The test servers are on loopback, which the real rule refuses. */
const isAllowed = (ip) => ip === '127.0.0.1' || ip === '::1';

let server;
let base;
const seen = [];

before(async () => {
	server = createServer((req, res) => {
		seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization });
		const redirect = (location) => res.writeHead(302, { location }).end();
		if (req.url === '/ok') return res.end('ok');
		if (req.url === '/moved') return redirect('/ok');
		if (req.url === '/loop') return redirect('/loop');
		if (req.url === '/to-metadata') return redirect('http://169.254.169.254/latest/');
		if (req.url === '/to-file') return redirect('file:///etc/passwd');
		if (req.url === '/no-head') return req.method === 'HEAD' ? res.writeHead(404).end() : res.end('ok');
		if (req.url === '/switch') return res.socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
		if (req.url === '/drops-head') return req.method === 'HEAD' ? res.socket.destroy() : res.end('ok');
		if (req.url === '/drops-all') return res.socket.destroy();
		if (req.url === '/hang') return undefined;
		return res.writeHead(404).end();
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
	server.closeAllConnections();
	server.close();
});

describe('address rules', () => {
	it('refuses private, loopback, link-local, reserved and embedded IPv4 addresses', () => {
		for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'not-an-ip', '']) {
			assert.equal(isPublicAddress(ip), false, ip);
		}
	});

	it('accepts ordinary public addresses', () => {
		for (const ip of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
	});

	it('checks the address a name resolves to', async () => {
		const error = await new Promise((resolve) => guardedLookup(isPublicAddress)('localhost', { all: true }, resolve));
		assert.equal(error.code, 'EPRIVATE');
	});
});

describe('probeUrl', () => {
	it('sends nothing to a private address, given as a number or as a name', async () => {
		seen.length = 0;
		const port = server.address().port;
		for (const host of ['127.0.0.1', 'localhost', '0x7f.1', '[::ffff:127.0.0.1]']) {
			const result = await probeUrl(`http://${host}:${port}/ok`);
			assert.equal(result.state, 'private_address', host);
			assert.equal(result.status, null);
		}
		assert.equal(seen.length, 0);
	});

	it('refuses a redirect to a private address', async () => {
		const result = await probeUrl(`${base}/to-metadata`, { isAllowed });
		assert.equal(result.state, 'private_address');
	});

	it('refuses a redirect to another protocol', async () => {
		assert.equal((await probeUrl(`${base}/to-file`, { isAllowed })).state, 'unreachable');
	});

	it('follows redirects and reports where they end', async () => {
		const result = await probeUrl(`${base}/moved`, { isAllowed });
		assert.equal(result.state, 'redirected');
		assert.equal(result.finalUrl, `${base}/ok`);
		assert.equal((await probeUrl(`${base}/ok`, { isAllowed })).state, 'live');
	});

	it('gives up on a redirect loop', async () => {
		const result = await probeUrl(`${base}/loop`, { isAllowed });
		assert.equal(result.state, 'unreachable');
		assert.equal(result.detail, 'too many redirects');
	});

	it('asks again with GET before it calls a page missing', async () => {
		assert.equal((await probeUrl(`${base}/no-head`, { isAllowed })).state, 'live');
		assert.equal((await probeUrl(`${base}/gone`, { isAllowed })).state, 'not_found');
	});

	it('settles when a site answers 101 and leaves HTTP', { timeout: 5000 }, async () => {
		assert.partialDeepStrictEqual(await probeUrl(`${base}/switch`, { isAllowed }), { state: 'unreachable', status: 101 });
	});

	it('asks again with GET when a site hangs up on HEAD', async () => {
		assert.equal((await probeUrl(`${base}/drops-head`, { isAllowed })).state, 'live');
		assert.equal((await probeUrl(`${base}/drops-all`, { isAllowed })).state, 'unreachable');
	});

	it('calls https on a plain http port a TLS failure', async () => {
		assert.equal((await probeUrl(`${base.replace('http:', 'https:')}/ok`, { isAllowed })).state, 'tls_failure');
	});

	it('stops at the time limit', async () => {
		const result = await probeUrl(`${base}/hang`, { isAllowed, timeoutMs: 100 });
		assert.equal(result.state, 'timeout');
	});

	it('never sends credentials written into an address', async () => {
		seen.length = 0;
		await probeUrl(`${base.replace('http://', 'http://user:secret@')}/ok`, { isAllowed });
		assert.equal(seen[0].authorization, undefined);
	});
});

describe('createLimiter', () => {
	it('holds one limit for work started from different places, and survives a failure', async () => {
		const limited = createLimiter(2);
		let active = 0;
		let peak = 0;
		const work = async () => {
			active += 1;
			peak = Math.max(peak, active);
			await new Promise((resolve) => setTimeout(resolve, 5));
			active -= 1;
		};
		await Promise.allSettled([limited(() => Promise.reject(new Error('x'))), ...Array.from({ length: 9 }, () => limited(work))]);
		assert.equal(active, 0);
		assert.equal(peak, 2);
	});
});
