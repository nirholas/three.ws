// MCP tools for the three.ws asset catalog: the ready-made props, characters,
// and motion clips the platform already publishes.
//
//   search_catalog   (free): one search across all three libraries and, by
//                    default, the public community avatars (three.ws/avatars/<id>).
//   get_catalog_item (free): one item in full, with its links and related items.
//   get_item_source  (free): paste-ready code that renders the item on any site.
//
// All three are free, unauthenticated public reads: they serve published CC0 and
// free-to-use manifests and avatars their owners made public, read nothing about
// the caller, and hold no user state. That is deliberate. An agent should be
// able to discover what three.ws already has and leave with working code before
// it ever signs in or pays for anything.
//
// The join and ranking live in api/_lib/asset-catalog.js; the code generation
// lives in api/_lib/asset-snippets.js; the community avatar match and its
// public-only projection live in api/_lib/public-avatar-search.js. This file is
// the MCP surface over them.

import { KINDS, searchCatalog, getCatalogItem, relatedItems } from '../../_lib/asset-catalog.js';
import { publicAvatarHit } from '../../_lib/public-avatar-search.js';
import { sourceFor, snippetFor, frameworksFor } from '../../_lib/asset-snippets.js';
import { resolveOrigin } from '../origin.js';
import { assetLinks, assetLinksText } from '../../_mcp-studio/asset-links.js';

const READ_ANNOTATIONS = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
};

function rpcError(code, message, data) {
	const e = new Error(message);
	e.code = code;
	e.data = data;
	return e;
}

function kindLabel(kind) {
	if (kind === 'object') return 'prop';
	if (kind === 'character') return 'rigged character';
	return 'motion clip';
}

// The four agent-first links (viewer, GLB, rendered poster, embed snippet) for a
// GLB item, so a client that renders nothing still leaves with links it can
// open and paste. Motion clips are JSON, not models, and carry none.
function agentLinks(item, origin) {
	if (item.kind === 'animation' || !item.url) return null;
	return assetLinks({
		base: origin,
		glbUrl: item.url,
		kind: item.kind,
		id: item.id,
		title: item.title,
		bytes: item.bytes,
		thumb: item.thumb,
	});
}

function itemLine(item) {
	const bits = [`\`${item.id}\``, item.title];
	if (item.license) bits.push(item.license);
	if (item.kind === 'animation' && item.duration_seconds) {
		bits.push(`${item.duration_seconds.toFixed(1)}s${item.loop ? ' loop' : ''}`);
	}
	const tags = item.tags.slice(0, 4).join(', ');
	return `- ${bits.join(' | ')}${tags ? ` | ${tags}` : ''}`;
}

function renderResults(result, query, origin) {
	if (!result.items.length) {
		return [
			`No catalog items match ${query ? `"${query}"` : 'that filter'}.`,
			`The catalog holds ${result.total} items. Try a broader term, or drop the kind/category filter.`,
		].join('\n');
	}
	const lines = [
		result.relaxed
			? `Nothing matches every word of "${query}". Showing the ${result.matched} items that match part of it, best first (${result.items.length} from offset ${result.offset}):`
			: `${result.matched} match${result.matched === 1 ? '' : 'es'}${query ? ` for "${query}"` : ''} (showing ${result.items.length} from offset ${result.offset}):`,
		'',
		...result.items.map((item) => {
			const links = assetLinksText(agentLinks(item, origin), '  ');
			return links ? `${itemLine(item)}\n${links}` : itemLine(item);
		}),
	];
	const kinds = Object.entries(result.facets.kinds)
		.map(([k, n]) => `${k} ${n}`)
		.join(', ');
	if (kinds) lines.push('', `Kinds: ${kinds}`);
	const cats = result.facets.categories.slice(0, 8).map((c) => `${c.value} (${c.count})`).join(', ');
	if (cats) lines.push(`Categories: ${cats}`);
	if (result.next_offset != null) lines.push(`More: call again with offset ${result.next_offset}.`);
	lines.push('', 'Next: get_item_source with an id above returns code you can paste.');
	return lines.join('\n');
}

function renderItem(item, related, links, agent) {
	const lines = [`# ${item.title}`, ''];
	if (agent) lines.push(assetLinksText(agent), '');
	lines.push(`\`${item.id}\`: a ${kindLabel(item.kind)}${item.license ? `, ${item.license}` : ''}.`);
	if (item.categories.length) lines.push(`Categories: ${item.categories.join(', ')}`);
	if (item.tags.length) lines.push(`Tags: ${item.tags.join(', ')}`);
	if (item.kind === 'animation') {
		lines.push(
			`Clip: ${item.duration_seconds ? `${item.duration_seconds.toFixed(2)}s` : 'unknown length'}, ${item.loop ? 'loops' : 'one-shot'}, THREE.AnimationClip JSON.`,
		);
	} else {
		lines.push(
			`Asset: GLB${item.bytes ? `, ${(item.bytes / 1024 / 1024).toFixed(1)} MB` : ''}${item.rigged ? ', rigged and animation-ready' : ''}.`,
		);
	}
	lines.push('', 'Links:', ...Object.entries(links).map(([k, v]) => `- ${k}: ${v}`));
	if (related.length) {
		lines.push('', 'Related:', ...related.map((r) => `- \`${r.id}\` ${r.title}`));
	}
	lines.push('', `Frameworks for get_item_source: ${frameworksFor(item).join(', ')}.`);
	return lines.join('\n');
}

// What search_catalog searches. "all" (the default) is the curated catalog plus
// the public community avatars; the other two narrow to one of them.
export const SEARCH_SCOPES = Object.freeze(['all', 'catalog', 'public_avatars']);

// A caller with no account gets at most this many community avatars per call,
// the same anti-enumeration cap search_public_avatars applies.
const ANON_AVATAR_LIMIT = 10;

/**
 * Whether a search_catalog call should also search the community avatars.
 * Under "all" that takes a query or tag (a bare browse stays the catalog's),
 * and the catalog-only filters (an animation kind, a catalog category, a later
 * catalog page) keep the call to the catalog.
 */
function searchesAvatars(args, scope) {
	if (scope === 'public_avatars') return true;
	if (scope !== 'all') return false;
	if (!args.q && !args.tag) return false;
	return args.kind !== 'animation' && !args.category && !(args.offset > 0);
}

/**
 * Public community avatars for a search_catalog call, projected to the public
 * hit shape. A database failure leaves the catalog half of the answer intact.
 */
async function findPublicAvatars({ q, tag, limit }) {
	try {
		// Loaded on use: the keyless studio serves this tool too, and a catalog
		// browse there should not load the avatar service.
		const { searchPublicAvatars } = await import('../../_lib/avatars.js');
		const result = await searchPublicAvatars({ q: q || undefined, tag: tag || undefined, limit });
		return { hits: (result?.avatars || []).map((a) => publicAvatarHit(a)).filter(Boolean), error: null };
	} catch (err) {
		return { hits: [], error: err?.message || 'public avatar search failed' };
	}
}

function avatarHitLine(hit) {
	const bits = [`\`${hit.id}\``, hit.name || hit.slug || 'untitled', hit.model_category];
	if (hit.is_rigged) bits.push('rigged');
	const tags = hit.tags.slice(0, 4).join(', ');
	const lines = [`- ${bits.join(' | ')}${tags ? ` | ${tags}` : ''}`, `  page: ${hit.page_url}`];
	if (hit.model_url) lines.push(`  glb: ${hit.model_url}`);
	return lines.join('\n');
}

function renderAvatarHits(found, query) {
	if (found.error) return 'Public community avatars could not be searched just now; try again shortly.';
	if (!found.hits.length) return `No public community avatars match ${query ? `"${query}"` : 'that filter'}.`;
	return [
		`${found.hits.length} public community avatar${found.hits.length === 1 ? '' : 's'}${query ? ` for "${query}"` : ''} (source "public_avatar", uploaded and shared by three.ws users):`,
		'',
		...found.hits.map(avatarHitLine),
	].join('\n');
}

export const toolDefs = [
	{
		name: 'search_catalog',
		title: 'Search the three.ws asset catalog',
		annotations: READ_ANNOTATIONS,
		description:
			'FREE, no account or payment. Search ready-made 3D assets on three.ws in one call: the curated CC0 catalog (3D props and objects, rigged humanoid characters, retargetable motion clips) and, by default, the public models and avatars three.ws users have uploaded and shared (pages at three.ws/avatars/<id>). ' +
			'Every result is labeled: source "catalog" items carry ids, titles, tags, licenses and CDN urls, plus category facets to narrow the next query; source "public_avatar" results carry id, name, slug, page_url, model_url, thumbnail_url, model_category, is_rigged and tags. ' +
			'Set scope to "catalog" or "public_avatars" to search only one of the two. Private and unlisted uploads never appear here. ' +
			'Use this before generating anything: if a ready-made prop, character or model already exists, dropping it in is instant and free where generating one is not. ' +
			'Feed a catalog id to get_item_source for code that renders it on any site.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				q: {
					type: 'string',
					maxLength: 200,
					description:
						'Free text, e.g. "wooden chair", "santa claus", "wave". Catalog items match on titles, names, tags and categories; public avatars on name, slug, description, tags and alt text, with spaces, hyphens and underscores treated alike. Every word must match somewhere, so start broad.',
				},
				scope: {
					type: 'string',
					enum: SEARCH_SCOPES,
					default: 'all',
					description:
						'What to search: "all" (default) the curated catalog plus public community avatars, "catalog" the curated CC0 catalog only, "public_avatars" public community avatars only.',
				},
				kind: {
					type: 'string',
					enum: KINDS,
					description:
						'Narrow to one library: object (CC0 props), character (rigged humanoids), animation (motion clips).',
				},
				category: { type: 'string', maxLength: 80, description: 'Exact category from a previous result\'s facets.' },
				tag: { type: 'string', maxLength: 80, description: 'Exact tag from a previous result\'s facets.' },
				limit: { type: 'integer', minimum: 1, maximum: 50, default: 12 },
				offset: { type: 'integer', minimum: 0, default: 0, description: 'Page offset. Use next_offset from the previous response.' },
			},
		},
		async handler(args = {}, auth, req) {
			const origin = resolveOrigin(req);
			const scope = SEARCH_SCOPES.includes(args.scope) ? args.scope : 'all';
			const limit = args.limit || 12;
			const [result, found] = await Promise.all([
				scope === 'public_avatars'
					? null
					: searchCatalog({
							q: args.q,
							kind: args.kind,
							category: args.category,
							tag: args.tag,
							limit,
							offset: args.offset || 0,
						}),
				searchesAvatars(args, scope)
					? findPublicAvatars({ q: args.q, tag: args.tag, limit: auth?.userId ? limit : Math.min(limit, ANON_AVATAR_LIMIT) })
					: null,
			]);
			// New objects, never the cached catalog rows: the links depend on the
			// request origin and must not leak into the next caller's result. A
			// character's own upstream `source` moves to `catalog_source` so every
			// result can carry the same `source` label.
			const items = (result?.items || []).map(({ source: upstream, ...item }) => ({
				...item,
				...(upstream !== undefined ? { catalog_source: upstream } : {}),
				...agentLinks(item, origin),
				source: 'catalog',
			}));
			const text = [result ? renderResults(result, args.q, origin) : null, found ? renderAvatarHits(found, args.q) : null]
				.filter(Boolean)
				.join('\n\n');
			return {
				content: [{ type: 'text', text }],
				structuredContent: {
					ok: true,
					scope,
					...(result || { matched: 0, total: 0, offset: 0, next_offset: null }),
					items,
					public_avatars: found ? found.hits : [],
					...(found?.error ? { public_avatars_unavailable: true } : {}),
				},
			};
		},
	},
	{
		name: 'get_catalog_item',
		title: 'Read one catalog item',
		annotations: READ_ANNOTATIONS,
		description:
			'FREE, no account or payment. Read one three.ws catalog item in full by its id from search_catalog (for example "object:adjustable_wrench"): metadata, license, CDN urls, the site links that preview or edit it, related items of the same kind, and which source frameworks get_item_source can emit for it. Use this after search_catalog to inspect one result before you embed it; for paste-ready code call get_item_source instead.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['id'],
			properties: {
				id: {
					type: 'string',
					maxLength: 200,
					description: 'Catalog id as `<kind>:<name>` from search_catalog. A bare name is also accepted.',
				},
			},
		},
		async handler(args = {}, _auth, req) {
			const item = await getCatalogItem(args.id);
			if (!item) {
				throw rpcError(-32602, `no catalog item with id "${args.id}"`, {
					hint: 'Call search_catalog first; ids look like "object:adjustable_wrench".',
				});
			}
			const origin = resolveOrigin(req);
			const { links } = sourceFor(item, origin);
			const related = await relatedItems(item, 6);
			const agent = agentLinks(item, origin);
			return {
				content: [{ type: 'text', text: renderItem(item, related, links, agent) }],
				structuredContent: {
					ok: true,
					...agent,
					item,
					links,
					related,
					frameworks: frameworksFor(item),
				},
			};
		},
	},
	{
		name: 'get_item_source',
		title: 'Get paste-ready source for a catalog item',
		annotations: READ_ANNOTATIONS,
		description:
			'FREE, no account or payment. Returns working code that renders one three.ws catalog item on any site: the <agent-3d> web component (pinned to the exact published version with its SRI hash), the <model-viewer> tag our own browse grids use, plain three.js with GLTFLoader, or a React component. ' +
			'Motion clips return three.js code that parses the clip JSON and plays it. Omit `framework` to get the one that fits the item; pass `all` to get every variant at once. ' +
			'Use this when you are ready to put a catalog item on a page or in an app; call get_catalog_item first if you still need its license or metadata.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['id'],
			properties: {
				id: { type: 'string', maxLength: 200, description: 'Catalog id from search_catalog.' },
				framework: {
					type: 'string',
					enum: ['agent-3d', 'model-viewer', 'three', 'react', 'all'],
					description:
						'Which form to emit. Defaults to the recommended one for the item kind. "all" returns every applicable variant.',
				},
			},
		},
		async handler(args = {}, _auth, req) {
			const item = await getCatalogItem(args.id);
			if (!item) {
				throw rpcError(-32602, `no catalog item with id "${args.id}"`, {
					hint: 'Call search_catalog first; ids look like "object:adjustable_wrench".',
				});
			}
			const origin = resolveOrigin(req);
			const agent = agentLinks(item, origin);
			const agentText = agent ? `${assetLinksText(agent)}\n\n` : '';

			if (args.framework === 'all') {
				const { snippets, links, frameworks } = sourceFor(item, origin);
				const text = frameworks
					.map((f) => `## ${f}\n\n\`\`\`${snippets[f].language}\n${snippets[f].code}\n\`\`\``)
					.join('\n\n');
				return {
					content: [{ type: 'text', text: `# ${item.title}\n\n${agentText}${text}` }],
					structuredContent: { ok: true, ...agent, item, frameworks, snippets, links },
				};
			}

			const snippet = snippetFor(item, args.framework, origin);
			if (!snippet) {
				throw rpcError(
					-32602,
					`framework "${args.framework}" does not apply to a ${kindLabel(item.kind)}`,
					{ available_frameworks: frameworksFor(item) },
				);
			}
			const text = [
				`# ${item.title} (${snippet.framework})`,
				'',
				...(agent ? [assetLinksText(agent), ''] : []),
				`\`\`\`${snippet.language}`,
				snippet.code,
				'```',
				'',
				...snippet.notes.map((n) => `- ${n}`),
				'',
				`Preview: ${snippet.links.preview || snippet.links.browse}`,
				item.license ? `License: ${item.license}` : 'License: free to use on three.ws.',
				`Other frameworks: ${snippet.available_frameworks.filter((f) => f !== snippet.framework).join(', ')}.`,
			].join('\n');
			return {
				content: [{ type: 'text', text }],
				structuredContent: { ok: true, ...agent, item, ...snippet },
			};
		},
	},
];
