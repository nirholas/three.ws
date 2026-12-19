// renderGlbToGifCpu as production loads it: plain Node ESM, not vitest.
//
// Every turntable failed in production with "GIFEncoder is not a function".
// gifenc 1.0.3 has no "exports" map, so Node ESM takes its CommonJS `main`,
// whose export names cjs-module-lexer cannot see: `await import('gifenc')`
// is only `{ default }` there. Vite and vitest resolve the package's ESM
// `module` build, which has the named exports, so render-gif.test.js passed
// while every real render failed. This test runs the real renderer in a child
// `node` process, with Node's own module resolution, and checks that a GIF
// comes out. The one module swapped is the model fetcher (through a Node
// resolve hook, the plain-Node counterpart of vi.mock), which hands over the
// real public/avatars/fox.glb so nothing touches the network.

import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RENDER_CPU = new URL('../../api/_lib/render-cpu.js', import.meta.url).href;
const FOX = fileURLToPath(new URL('../../public/avatars/fox.glb', import.meta.url));

// The model fetcher, swapped for one that reads the GLB named in the env.
const FETCH_STUB = `
import { readFileSync } from 'node:fs';
export class FetchModelError extends Error {}
export function suppliedModelBytes(bytes) { return bytes; }
export async function fetchModel() { return { bytes: new Uint8Array(readFileSync(process.env.RENDER_GIF_TEST_GLB)) }; }
`;
const STUB_URL = `data:text/javascript,${encodeURIComponent(FETCH_STUB)}`;
const HOOKS = `
const STUB = ${JSON.stringify(STUB_URL)};
export async function resolve(specifier, context, next) {
	const found = await next(specifier, context);
	return found.url.endsWith('/api/_lib/fetch-model.js') ? { url: STUB, shortCircuit: true } : found;
}
`;

// In-thread registerHooks where Node has it (22.15+), the async register()
// before that.
const SCRIPT = `
import * as nodeModule from 'node:module';
const STUB = ${JSON.stringify(STUB_URL)};
if (typeof nodeModule.registerHooks === 'function') {
	nodeModule.registerHooks({
		resolve(specifier, context, next) {
			const found = next(specifier, context);
			return found.url.endsWith('/api/_lib/fetch-model.js') ? { url: STUB, shortCircuit: true } : found;
		},
	});
} else {
	nodeModule.register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(HOOKS)}`)});
}
const { renderGlbToGifCpu } = await import(process.argv[1]);
const gif = await renderGlbToGifCpu({
	glbUrl: 'https://three.ws/avatars/fox.glb',
	width: 64, height: 64, frames: 3, fps: 12, spin: 360, background: '#101010', supersample: 1,
});
process.stdout.write(JSON.stringify({
	header: gif.subarray(0, 6).toString('latin1'),
	width: gif.readUInt16LE(6),
	height: gif.readUInt16LE(8),
	trailer: gif[gif.length - 1],
	bytes: gif.length,
}));
`;

function runNode(args) {
	return new Promise((resolve) => {
		const env = { ...process.env, RENDER_GIF_TEST_GLB: FOX };
		execFile(process.execPath, ['--input-type=module', '-e', SCRIPT, ...args], { env, timeout: 90_000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
			resolve({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) });
		});
	});
}

describe('renderGlbToGifCpu under plain Node', () => {
	it('encodes a GIF89a, with gifenc loaded by Node rather than vitest', async () => {
		const out = await runNode([RENDER_CPU]);
		expect(out.stderr).not.toMatch(/is not a function/);
		expect(out.code, out.stderr.split('\n').slice(0, 5).join('\n')).toBe(0);
		const gif = JSON.parse(out.stdout);
		expect(gif.header).toBe('GIF89a');
		expect([gif.width, gif.height]).toEqual([64, 64]);
		expect(gif.trailer).toBe(0x3b);
		expect(gif.bytes).toBeGreaterThan(100);
	}, 120_000);
});
