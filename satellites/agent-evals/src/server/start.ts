import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_RUN_CONFIG } from '../core/types.ts';
import { createApp } from './app.ts';

const apiKey = process.env.THREE_WS_API_KEY ?? '';
if (apiKey === '') {
	console.error('agent-evals server: set THREE_WS_API_KEY (a three.ws API key) before starting.');
	process.exit(1);
}
const baseUrl = process.env.THREE_WS_BASE_URL ?? DEFAULT_RUN_CONFIG.baseUrl;
const port = Number(process.env.PORT ?? 8787);
// The server runs evals as you, so it only listens on this machine.
const host = process.env.HOST ?? '127.0.0.1';
const webDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');

const server = createApp({
	baseUrl,
	apiKey,
	...(existsSync(join(webDir, 'index.html')) ? { webDir } : {}),
});
server.listen(port, host, () => {
	console.log(`agent-evals listening on http://${host}:${String(port)} (calling ${baseUrl})`);
});
