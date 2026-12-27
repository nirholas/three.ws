// The Portal MCP tools, free of the MCP SDK so a host can mount them in its own
// server (three.ws serves them on https://three.ws/mcp/3d) as well as the stdio
// server in ./mcp.js. Each tool's run takes its transport from the caller as a
// second argument with three optional fields: endpoint, the Portal API (default
// https://three.ws/api/portal); page, the walkable page links point at; and
// fetch, the fetch to use (default the global one).

import { z } from 'zod';

import { fetchWorld, fetchOutline, describeWorld, PORTAL_API, PORTAL_PAGE, PortalError } from './index.js';

const READ = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true });

/** One shape for every tool result, so a host never has to guess. */
function ok(summary, extra, { endpoint, page }) {
	const structuredContent = {
		...summary,
		walk_url: `${page}?url=${encodeURIComponent(summary.source)}`,
		glb_url: `${endpoint}?url=${encodeURIComponent(summary.source)}&format=glb`,
		...extra,
	};
	return {
		content: [{ type: 'text', text: JSON.stringify(structuredContent, null, 2) }],
		structuredContent,
	};
}

function fail(err) {
	const code = err instanceof PortalError ? err.code : 'portal_error';
	const message = err?.message || 'Portal could not build that world.';
	return {
		content: [{ type: 'text', text: `${code}: ${message}` }],
		structuredContent: { error: code, error_description: message },
		isError: true,
	};
}

function transport(opts = {}) {
	return { endpoint: opts.endpoint || PORTAL_API, page: opts.page || PORTAL_PAGE, fetch: opts.fetch };
}

export const PORTAL_TOOLS = Object.freeze([
	{
		name: 'walk_site',
		title: 'Walk a website in 3D',
		description:
			'Turn any public web page into a walkable 3D world and return its structure: districts (one per section, sized by how much it says), doors (one per link), billboards (one per image), plus a link a human can walk and a GLB download. Honours robots.txt and reads each page once, cached for an hour.',
		inputSchema: {
			url: z.string().min(3).describe('The page to explore, e.g. "example.com" or "https://example.com/docs".'),
			include_links: z.boolean().optional().describe('Include every door target (default true).'),
		},
		annotations: READ,
		async run({ url, include_links = true }, opts) {
			const t = transport(opts);
			try {
				const { world, cached } = await fetchWorld(url, { endpoint: t.endpoint, include: 'world', fetch: t.fetch });
				const summary = describeWorld(world);
				return ok(
					{ source: url, cached, ...summary },
					include_links ? { doors_detail: world.doors.map((d) => ({ label: d.label, href: d.href, internal: d.internal })) } : {},
					t,
				);
			} catch (err) {
				return fail(err);
			}
		},
	},
	{
		name: 'site_shape',
		title: 'Read a page as structure',
		description:
			'The cheap read: a page reduced to its heading spine with the weight of each section (words, paragraphs, code blocks, links, images). No world, no links list. Use it to compare pages, find the thin sections of a site, or decide what to read in full.',
		inputSchema: {
			url: z.string().min(3).describe('The page to read.'),
		},
		annotations: READ,
		async run({ url }, opts) {
			const t = transport(opts);
			try {
				const { outline, cached } = await fetchOutline(url, { endpoint: t.endpoint, fetch: t.fetch });
				return ok(
					{
						source: url,
						cached,
						host: outline.host,
						title: outline.title,
						description: outline.description,
						words: outline.words,
						sections: outline.sections.map((s) => ({
							heading: s.heading,
							level: s.level,
							words: s.words,
							paragraphs: s.paragraphs,
							code_blocks: s.codeBlocks,
							links: s.links.length,
							images: s.images.length,
							summary: s.summary,
						})),
					},
					{},
					t,
				);
			} catch (err) {
				return fail(err);
			}
		},
	},
]);
