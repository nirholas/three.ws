/**
 * Loaded with `node --import` before the program under test. Answers for GitHub
 * and npm from the table below, and sends every other host name to this machine,
 * so the programs run unchanged without touching the network.
 *
 * FAKE_SITE_PORT is the port of a local server that plays the probed sites.
 *
 * Three owners exist: "someone" with a good and a bad repository, "limited",
 * for whom GitHub lists a repository and then refuses everything else, and
 * "silent", for whom it never answers.
 */

import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import { BlockList } from 'node:net';

const port = process.env.FAKE_SITE_PORT;

dns.lookup = (hostname, options, callback) => {
	if (hostname.startsWith('gone.')) return callback(Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }));
	return callback(null, [{ address: '127.0.0.1', family: 4 }]);
};
syncBuiltinESMExports();
// Loopback stands in for the public internet here.
const realCheck = BlockList.prototype.check;
BlockList.prototype.check = function check(address, family) {
	return address === '127.0.0.1' ? false : realCheck.call(this, address, family);
};

const json = (value, status = 200) => new Response(JSON.stringify(value), { status });

const repos = {
	'good-widget': {
		record: { description: 'Keeps its promises', homepage: `http://good-widget.dev:${port}/`, stargazers_count: 5, topics: ['a', 'b', 'c'], license: { spdx_id: 'MIT' } },
		readme: `# good-widget\n\n${'A widget. '.repeat(80)}\n\n\`npm install good-widget\`\n\n[Manual](http://manual.dev:${port}/)\n`,
		manifest: { name: 'good-widget', version: '1.0.0' }
	},
	'bad-widget': {
		record: { homepage: `http://gone.bad-widget.dev:${port}/`, stargazers_count: 1 },
		readme: `# bad-widget\n\n\`npm install never-published-widget\`\n\n[Guide](http://manual.dev:${port}/missing)\n`,
		manifest: null
	}
};

globalThis.fetch = async (input) => {
	const url = new URL(input);
	if (url.hostname === 'registry.npmjs.org') {
		return url.pathname === '/good-widget' ? json({ 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': {} } }) : json({}, 404);
	}
	if (url.pathname === '/users/someone/repos') {
		return json(Object.entries(repos).map(([name, { record }]) => ({ name, full_name: `someone/${name}`, html_url: `https://github.com/someone/${name}`, default_branch: 'main', pushed_at: new Date().toISOString(), ...record })));
	}
	if (url.pathname === '/users/silent/repos') return new Promise(() => {});
	if (url.pathname === '/users/limited/repos') {
		return json([{ name: 'fine', full_name: 'limited/fine', description: 'Fine', topics: ['a', 'b', 'c'], license: { spdx_id: 'MIT' }, pushed_at: new Date().toISOString() }]);
	}
	if (url.pathname.includes('/limited/')) return new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
	const name = Object.keys(repos).find((key) => url.pathname.includes(`/someone/${key}/`));
	if (!name) return json({ message: 'Not Found' }, 404);
	if (url.pathname.endsWith('/readme')) return new Response(repos[name].readme);
	if (url.pathname.endsWith('/package.json')) return repos[name].manifest ? json(repos[name].manifest) : json({}, 404);
	if (url.pathname.endsWith('/contents/')) return json(name === 'good-widget' ? [{ name: 'docs', type: 'dir' }] : []);
	return json({}, 404);
};
