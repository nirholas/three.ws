// Finds a ready-made 3D object in the free three.ws library. It finds; it does not generate.

import { ToolError } from './coinbase.js';

const HOSTS = /^(three\.ws|[a-z0-9-]+\.r2\.dev)$/;

export async function findObject(what, fetchFn = fetch) {
	const q = String(what ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
	if (!q) throw new ToolError('Say what to show, like "coffee cup".');
	let items;
	try {
		const res = await fetchFn('https://three.ws/api/mcp-studio', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_catalog', arguments: { q, kind: 'object', limit: 5 } } }),
			signal: AbortSignal.timeout(10_000),
		});
		const text = await res.text();
		items = JSON.parse(text.includes('data: ') ? text.split('data: ')[1] : text).result.structuredContent.items;
	} catch {
		throw new ToolError('The 3D library did not answer. Try again.');
	}
	const found = (items ?? []).find((i) => {
		try {
			const url = new URL(i.glb_url);
			return i.license === 'CC0' && url.protocol === 'https:' && HOSTS.test(url.hostname);
		} catch {
			return false;
		}
	});
	if (!found) throw new ToolError(`The 3D library has no "${q}". Try a simple word, like "chair".`);
	return { title: String(found.title).replace(/\s*\d+$/, '').slice(0, 60), glb: found.glb_url };
}
