// Team asset store tools: find and fetch assets in a workspace the caller belongs
// to (docs/asset-store.md). Same code path as GET /api/workspaces/:id/assets, so a
// viewer, an editor and an agent see the same library with the same roles.
//
// All three need a signed-in account (OAuth bearer or API key): a workspace is
// private to its members, and an anonymous pay-per-call session has no membership.

import { limits } from '../../_lib/rate-limit.js';
import * as store from '../../_lib/asset-store/store.js';
import { searchAssets } from '../../_lib/asset-store/search.js';

function result(text, structured, isError = false) {
	return { content: [{ type: 'text', text }], structuredContent: structured, ...(isError ? { isError: true } : {}) };
}

const signIn = () =>
	result(
		'Sign in to use workspace assets. A workspace is private to its members, so this needs a signed-in account (OAuth or an API key), not an anonymous session.',
		{ status: 'sign_in_required' },
		true,
	);

async function guarded(args, auth, fn) {
	if (!auth?.userId) return signIn();
	const rl = await limits.mcp3dStatus(auth.userId);
	if (!rl.success) {
		const e = new Error('rate_limited');
		e.code = -32000;
		e.data = { retry_after: Math.ceil((rl.reset - Date.now()) / 1000) };
		throw e;
	}
	try {
		return await fn();
	} catch (err) {
		if (err instanceof store.StoreError) return result(err.message, { error: true, code: err.code, status: err.status }, true);
		throw err;
	}
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const brief = (a) => `${a.name} (${a.class}, ${a.polycount ?? '?'} tris, ${a.license}, v${a.latest_version})`;

export const toolDefs = [
	{
		name: 'list_workspaces',
		title: 'List the asset workspaces you belong to',
		annotations: READ_ONLY,
		description:
			'List the team asset workspaces the signed-in account belongs to, with the caller role (owner, editor or viewer) and how many assets each holds. Use this first to find the workspace id that search_workspace_assets and get_workspace_asset need.',
		inputSchema: { type: 'object', additionalProperties: false, properties: {} },
		scope: 'avatars:read',
		handler: (args, auth) =>
			guarded(args, auth, async () => {
				const workspaces = await store.listWorkspaces(auth.userId);
				const text = workspaces.length
					? workspaces.map((w) => `${w.name} [${w.id}] role ${w.role}, ${w.asset_count} asset(s)`).join('\n')
					: 'You are not in any workspace yet. Create one at https://three.ws/workspace.';
				return result(text, { workspaces });
			}),
	},
	{
		name: 'search_workspace_assets',
		title: 'Search a team asset library',
		annotations: READ_ONLY,
		description:
			'Search the shared 3D asset library of a workspace by words and meaning, filtered by class, license and polygon count. ' +
			'Returns each asset with its newest version, thumbnail, polygon count, license and attribution. Omit q to browse. ' +
			'The result says mode "hybrid" when meaning was used and "text" when only words were. Use this to find an asset in a team library, then get_workspace_asset for a download link.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				workspace_id: { type: 'string', format: 'uuid', description: 'From list_workspaces.' },
				q: { type: 'string', maxLength: 200, description: 'What you are looking for, for example "wooden desk lamp".' },
				class: { type: 'string', enum: store.ASSET_CLASSES, description: 'Only this class of asset.' },
				license: { type: 'string', maxLength: 80, description: 'Exact license name, for example CC0.' },
				min_polycount: { type: 'integer', minimum: 0, description: 'Triangles in the newest version, at least.' },
				max_polycount: { type: 'integer', minimum: 0, description: 'Triangles in the newest version, at most.' },
				tag: { type: 'string', maxLength: 32 },
				limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
			},
			required: ['workspace_id'],
		},
		scope: 'avatars:read',
		handler: (args, auth) =>
			guarded(args, auth, async () => {
				const ws = await store.requireRole(args.workspace_id, auth.userId, 'read');
				const out = await searchAssets(ws.id, { ...args, limit: args.limit ?? 20 });
				const text = out.results.length
					? `${out.total} match(es), ${out.mode} search:\n${out.results.map((a) => `- ${brief(a)} [${a.id}]`).join('\n')}`
					: 'No asset matches. Loosen the filters, or add one in the workspace.';
				return result(text, { workspace: { id: ws.id, name: ws.name, role: ws.role }, ...out });
			}),
	},
	{
		name: 'get_workspace_asset',
		title: 'Fetch an asset from a team library',
		annotations: READ_ONLY,
		description:
			'Fetch one workspace asset: every version with its GLB link, hash, polygon count, license, attribution and lineage (the prompt, scan or remix it came from). ' +
			'Pass version for a specific one; the default is the newest. Use this to get a download link for a workspace asset, and check license and attribution before using the model.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				workspace_id: { type: 'string', format: 'uuid' },
				asset_id: { type: 'string', format: 'uuid' },
				version: { type: 'integer', minimum: 1, description: 'A specific version number. Default: the newest.' },
			},
			required: ['workspace_id', 'asset_id'],
		},
		scope: 'avatars:read',
		handler: (args, auth) =>
			guarded(args, auth, async () => {
				const ws = await store.requireRole(args.workspace_id, auth.userId, 'use');
				const asset = await store.getAsset(ws.id, args.asset_id);
				if (!asset || !asset.versions.length) return result('No such asset in this workspace.', { error: true, code: 'asset_not_found' }, true);
				const wanted = args.version ?? asset.latest_version;
				const version = asset.versions.find((v) => v.version === wanted);
				if (!version) return result(`Version ${wanted} does not exist. The newest is ${asset.latest_version}.`, { error: true, code: 'version_not_found' }, true);
				const credit = version.attribution ? ` Attribution: ${version.attribution}.` : '';
				return result(
					`${asset.name} v${version.version} of ${asset.latest_version}: ${version.glb_url}\nLicense ${version.license}.${credit} ${version.polycount} triangles.`,
					{ asset: { ...asset, versions: asset.versions }, version },
				);
			}),
	},
];

export default { toolDefs };
