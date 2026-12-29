// Drives Chromium over the DevTools protocol. It only attaches to pages:
// attaching to the service worker would stop Chrome from ever shutting it down,
// and that shutdown is one of the things under test.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export async function until(check, { timeout = 45_000, every = 100, what = 'condition' } = {}) {
	const end = Date.now() + timeout;
	for (;;) {
		const value = await check();
		if (value) return value;
		if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
		await sleep(every);
	}
}

/** Chrome derives an unpacked extension's id from the folder it is loaded from. */
function extensionId(dir) {
	const hex = createHash('sha256').update(realpathSync(dir)).digest('hex').slice(0, 32);
	return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');
}

export async function launchChrome({ executable, extensionDir, profileDir, port, flags = [] }) {
	await mkdir(profileDir, { recursive: true });
	const child = spawn(executable, [
		'--headless=new',
		'--remote-debugging-port=0',
		`--user-data-dir=${profileDir}`,
		`--disable-extensions-except=${extensionDir}`,
		`--load-extension=${extensionDir}`,
		// Send three.ws to the fake server and let no other name resolve.
		`--host-resolver-rules=MAP three.ws:443 127.0.0.1:${port}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`,
		'--ignore-certificate-errors',
		'--no-first-run',
		// Otherwise headless pages count as covered and are never drawn.
		'--disable-backgrounding-occluded-windows',
		'--disable-background-networking',
		'--disable-component-update',
		'--enable-unsafe-swiftshader',
		...flags,
		'about:blank',
	], {
		stdio: 'ignore',
		// Chromium puts a socket in TMPDIR and stops if its path is over 107 bytes,
		// so use a relative one.
		cwd: profileDir,
		env: { ...process.env, TMPDIR: '.' },
	});
	const exited = new Promise((resolve) => child.once('exit', resolve));
	let spawnError = null;
	child.once('error', (err) => (spawnError = err));

	const active = await until(async () => {
		if (spawnError) throw spawnError;
		if (child.exitCode !== null) throw new Error(`Chromium exited with code ${child.exitCode}`);
		return readFile(join(profileDir, 'DevToolsActivePort'), 'utf8').catch(() => null);
	}, { what: 'Chromium to start' }).catch((err) => {
		child.kill('SIGKILL');
		throw err;
	});
	const [debugPort, path] = active.trim().split('\n');

	const socket = new WebSocket(`ws://127.0.0.1:${debugPort}${path}`);
	await new Promise((resolve, reject) => {
		socket.onopen = resolve;
		socket.onerror = () => reject(new Error('Could not connect to Chromium'));
	});
	let nextId = 0;
	const waiting = new Map();
	const errors = [];
	socket.onmessage = ({ data }) => {
		const msg = JSON.parse(data);
		if (msg.method === 'Runtime.exceptionThrown') {
			const { text, exception } = msg.params.exceptionDetails;
			errors.push(exception?.description || text);
		}
		const pending = waiting.get(msg.id);
		if (!pending) return;
		waiting.delete(msg.id);
		if (msg.error) pending.reject(new Error(msg.error.message));
		else pending.resolve(msg.result);
	};
	const call = (method, params = {}, sessionId) =>
		new Promise((resolve, reject) => {
			const id = ++nextId;
			waiting.set(id, { resolve, reject });
			socket.send(JSON.stringify({ id, method, params, sessionId }));
		});

	const targets = async () => (await call('Target.getTargets')).targetInfos;
	const extensionUrl = `chrome-extension://${extensionId(extensionDir)}/`;
	// Installing opens the settings page. Wait for it, or it takes the front later.
	await until(async () => (await targets()).some((t) => t.url === `${extensionUrl}options.html`), { what: 'the settings page' });

	async function openPage(file, { reducedMotion = false } = {}) {
		const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
		const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
		await call('Runtime.enable', {}, sessionId);
		await call('Page.enable', {}, sessionId);
		if (reducedMotion) {
			await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }, sessionId);
		}
		await call('Page.bringToFront', {}, sessionId);
		await call('Page.navigate', { url: extensionUrl + file }, sessionId);
		async function evaluate(expression) {
			const { result, exceptionDetails } = await call(
				'Runtime.evaluate',
				{ expression, awaitPromise: true, returnByValue: true, userGesture: true },
				sessionId,
			);
			if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
			return result.value;
		}
		await until(() => evaluate(`document.readyState === 'complete' && location.href !== 'about:blank'`), { what: `${file} to load` });
		return {
			evaluate,
			until: (expression, options) => until(() => evaluate(expression), { what: expression, ...options }),
			screenshot: async (clip) =>
				Buffer.from((await call('Page.captureScreenshot', { format: 'png', ...(clip && { clip: { ...clip, scale: 1 } }) }, sessionId)).data, 'base64'),
			close: () => call('Target.closeTarget', { targetId }),
		};
	}

	return {
		openPage,
		errors,
		async close() {
			await call('Browser.close').catch(() => {});
			socket.close();
			const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
			await exited;
			clearTimeout(timer);
		},
	};
}
