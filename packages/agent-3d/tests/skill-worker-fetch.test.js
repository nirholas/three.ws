// The worker script removes what skill code has no use for and wraps fetch before
// any skill runs. These tests run it in a bare scope with stand-in network APIs,
// then act as skill code in that same scope.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../src/skills/sandbox-worker.js', import.meta.url), 'utf8');
const URL_A = 'https://site.example.com/api';

let scope;
let sent;

beforeEach(() => {
	sent = [];
	scope = vm.createContext({
		Request,
		WebSocket: vi.fn(),
		WebSocketStream: vi.fn(),
		// Reads its arguments as a browser does: options win over the Request's own.
		fetch: async (input, init) => {
			const { url, method, credentials } = new Request(input, init);
			sent.push({ url, method, credentials });
		},
	});
	scope.self = scope;
	vm.runInContext(SOURCE, scope);
});

const skill = (code) => vm.runInContext(`(async () => { ${code} })()`, scope);

describe('skill worker', () => {
	it.each([
		['an address', `fetch('${URL_A}')`],
		['options that ask for cookies', `fetch('${URL_A}', { credentials: 'include' })`],
		['a Request that asks for cookies', `fetch(new Request('${URL_A}', { credentials: 'include' }))`],
	])('sends no cookies for %s', async (_name, code) => {
		await skill(`await ${code}`);
		expect(sent).toEqual([{ url: URL_A, method: 'GET', credentials: 'omit' }]);
	});

	it("keeps a Request's other settings", async () => {
		await skill(`await fetch(new Request('${URL_A}', { method: 'POST', body: 'x' }))`);
		expect(sent).toEqual([{ url: URL_A, method: 'POST', credentials: 'omit' }]);
	});

	it('sends no cookies after skill code replaces Request', async () => {
		await skill(`
			const real = new Request('${URL_A}', { credentials: 'include' });
			self.Request = function () { return real; };
			Object.defineProperty(self.Request, Symbol.hasInstance, { value: () => true });
			await fetch('${URL_A}');
			await fetch(real);
		`);
		expect(sent.map((r) => r.credentials)).toEqual(['omit', 'omit']);
	});

	it('leaves no socket API', async () => {
		expect(await skill('return [typeof WebSocket, typeof WebSocketStream]')).toEqual(['undefined', 'undefined']);
	});
});
