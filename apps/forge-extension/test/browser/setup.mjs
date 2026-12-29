import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchChrome } from './chrome.mjs';
import { startFakeThreeWs } from './fake-three-ws.mjs';

const executable = process.env.CHROME_PATH;
export const options = { skip: executable ? false : 'set CHROME_PATH to a Chromium or Chrome for Testing binary', timeout: 180_000 };

/** Run `use({ chrome, server })` with the built extension loaded, then clean up. */
export async function withExtension(serverOptions, use) {
	const dir = mkdtempSync(join(tmpdir(), 'forge-extension-'));
	let server;
	let chrome;
	try {
		server = await startFakeThreeWs({ dir, ...serverOptions });
		chrome = await launchChrome({
			executable,
			extensionDir: join(import.meta.dirname, '..', '..', 'dist'),
			profileDir: join(dir, 'profile'),
			port: server.port,
			flags: process.env.CHROME_FLAGS?.split(' ') ?? [],
		});
		await use({ chrome, server });
	} finally {
		await chrome?.close();
		server?.close();
		rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	}
}
