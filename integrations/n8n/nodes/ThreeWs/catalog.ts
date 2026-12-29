// REST client for the free three.ws asset catalog (GET /api/catalog), model
// inspection (GET /api/3d/inspect) and the GLB renderer (POST /api/render/glb).

import { call, callBinary, ForgeFailure, viewerUrl, type HttpRequest } from './forge';

type Json = Record<string, unknown>;

/** The most items /api/catalog returns in one page. */
export const CATALOG_PAGE_SIZE = 50;

export interface AssetSearch {
	query?: string;
	kind?: string;
	category?: string;
	tag?: string;
	returnAll: boolean;
	limit: number;
}

/** Search the catalog, following next_offset when every match is wanted. */
export async function searchAssets(
	http: HttpRequest,
	baseUrl: string,
	search: AssetSearch,
): Promise<Json[]> {
	const items: Json[] = [];
	let offset = 0;
	for (;;) {
		const want = search.returnAll
			? CATALOG_PAGE_SIZE
			: Math.min(CATALOG_PAGE_SIZE, search.limit - items.length);
		const params = new URLSearchParams({ limit: String(want), offset: String(offset) });
		if (search.query) params.set('q', search.query);
		if (search.kind) params.set('kind', search.kind);
		if (search.category) params.set('category', search.category);
		if (search.tag) params.set('tag', search.tag);
		const page = await call(http, {
			method: 'GET',
			url: `${baseUrl}/api/catalog?${params}`,
			timeout: 30000,
		});
		const found = Array.isArray(page.items) ? (page.items as Json[]) : [];
		items.push(...found);
		const next = typeof page.next_offset === 'number' ? page.next_offset : null;
		const enough = !search.returnAll && items.length >= search.limit;
		if (enough || found.length === 0 || next === null || next <= offset) break;
		offset = next;
	}
	return search.returnAll ? items : items.slice(0, search.limit);
}

export interface CatalogDetail {
	item: Json;
	links: Json;
	related: Json[];
	frameworks: string[];
	snippets: Record<string, { language?: string; code?: string }>;
}

export async function getAsset(
	http: HttpRequest,
	baseUrl: string,
	id: string,
): Promise<CatalogDetail> {
	if (!id)
		throw new ForgeFailure(
			"Enter an 'Asset ID' such as object:adjustable_wrench. Get Many returns them.",
			'missing_id',
		);
	const body = await call(http, {
		method: 'GET',
		url: `${baseUrl}/api/catalog?id=${encodeURIComponent(id)}`,
		timeout: 30000,
	});
	return {
		item: (body.item ?? {}) as Json,
		links: (body.links ?? {}) as Json,
		related: Array.isArray(body.related) ? (body.related as Json[]) : [],
		frameworks: Array.isArray(body.frameworks) ? (body.frameworks as string[]) : [],
		snippets: (body.snippets ?? {}) as CatalogDetail['snippets'],
	};
}

/** The fields most workflows use from a catalog item. */
export function simplifyAsset(baseUrl: string, item: Json, links: Json = {}): Json {
	const glbUrl = typeof item.url === 'string' ? item.url : null;
	return {
		id: item.id ?? null,
		title: item.title ?? null,
		kind: item.kind ?? null,
		license: item.license ?? null,
		categories: Array.isArray(item.categories) ? item.categories : [],
		tags: Array.isArray(item.tags) ? item.tags : [],
		glbUrl,
		viewerUrl: glbUrl ? viewerUrl(baseUrl, glbUrl) : null,
		thumbnailUrl: item.thumb ?? null,
		sizeBytes: item.bytes ?? null,
		...(links.ar ? { arUrl: links.ar } : {}),
	};
}

/** Paste-ready code for one framework, or every framework the asset supports. */
export function embedCode(detail: CatalogDetail, framework: string): Json[] {
	const wanted = framework === 'all' ? detail.frameworks : [framework];
	const out: Json[] = [];
	for (const name of wanted) {
		const snippet = detail.snippets[name];
		if (!snippet?.code) continue;
		out.push({
			id: detail.item.id ?? null,
			title: detail.item.title ?? null,
			framework: name,
			language: snippet.language ?? null,
			code: snippet.code,
		});
	}
	if (out.length === 0) {
		throw new ForgeFailure(
			`This asset has no ${framework} code. It supports: ${detail.frameworks.join(', ') || 'none'}. Pick one of those in 'Framework'.`,
			'framework_unavailable',
		);
	}
	return out;
}

// ── inspection ─────────────────────────────────────────────────────────────

export async function inspectModel(
	http: HttpRequest,
	baseUrl: string,
	glbUrl: string,
): Promise<Json> {
	if (!/^https?:\/\//i.test(glbUrl)) {
		throw new ForgeFailure(
			'The model URL must be a public http(s) link to a .glb or .gltf file.',
			'invalid_glb_url',
		);
	}
	return call(http, {
		method: 'GET',
		url: `${baseUrl}/api/3d/inspect?url=${encodeURIComponent(glbUrl)}`,
		timeout: 120000,
	});
}

/** Camera for each named view: degrees around the model and above the horizon. */
export const VIEW_CAMERAS: Record<string, { azimuth?: number; elevation?: number }> = {
	'three-quarter': {},
	front: { azimuth: 0, elevation: 10 },
	side: { azimuth: 90, elevation: 10 },
	back: { azimuth: 180, elevation: 10 },
	top: { azimuth: 0, elevation: 80 },
	bottom: { azimuth: 0, elevation: -80 },
};

export async function renderView(
	http: HttpRequest,
	baseUrl: string,
	glbUrl: string,
	view: string,
	size: number,
): Promise<Buffer> {
	const camera = VIEW_CAMERAS[view];
	if (!camera)
		throw new ForgeFailure(`'${view}' is not a view three.ws can render.`, 'invalid_view');
	return callBinary(http, {
		method: 'POST',
		url: `${baseUrl}/api/render/glb`,
		body: { glbUrl, width: size, height: size, ...camera },
		timeout: 120000,
	});
}
