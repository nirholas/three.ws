import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { buildEntry, proxyInvocation } from '../src/entries.js';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const LAUNCH = ['-y', '-p', '@three-ws/cli', 'three-ws'];

describe('proxyInvocation', () => {
	it('names the published package and a bin that package has', () => {
		expect(LAUNCH[2]).toBe(pkg.name);
		expect(Object.keys(pkg.bin)).toContain(LAUNCH[3]);
	});

	it('runs the published package from the npm cache or an install', () => {
		for (const cliPath of [
			'/home/u/.npm/_npx/0a1b/node_modules/@three-ws/cli/src/cli.js',
			'/usr/lib/node_modules/@three-ws/cli/src/cli.js',
			'C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@three-ws\\cli\\src\\cli.js',
		]) {
			expect(proxyInvocation({ platform: 'linux', cliPath })).toEqual({ command: 'npx', args: LAUNCH });
			expect(proxyInvocation({ platform: 'win32', cliPath })).toEqual({ command: 'cmd', args: ['/c', 'npx', ...LAUNCH] });
		}
	});

	it('pins a source checkout', () => {
		expect(proxyInvocation({ cliPath: '/src/three-ws-cli/src/cli.js', nodePath: '/usr/bin/node' })).toEqual({ command: '/usr/bin/node', args: ['/src/three-ws-cli/src/cli.js'] });
	});

	it('puts that launcher in the entry a client gets', () => {
		const entry = buildEntry({
			client: { stdio: (e) => e },
			server: { slug: 'three-ws', url: 'https://three.ws/mcp', auth: 'required' },
			mode: 'apikey',
			apiKey: 'sk_live_entries_test_key',
			proxy: proxyInvocation({ platform: 'linux', cliPath: '/usr/lib/node_modules/@three-ws/cli/src/cli.js' }),
		});
		expect(entry).toEqual({
			command: 'npx',
			args: [...LAUNCH, 'proxy', 'https://three.ws/mcp', '--server', 'three-ws'],
			env: { THREE_WS_API_KEY: 'sk_live_entries_test_key' },
		});
	});
});
