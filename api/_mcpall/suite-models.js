// The signed-in account's own models on the 3D suite (/mcp/3d), and the
// in-chat viewer.
//
//   list_my_models  the account's finished models, newest first, every
//                   visibility, with viewer, AR and GLB links
//   get_model       one of them by id; also the preview delete_model needs
//   delete_model    removes one for good: its row, its files and its CDN copies
//   view_model      shows a model inside the conversation (MCP Apps widget, and
//                   the Apps SDK template alias ChatGPT reads)
//
// Every model a generation tool makes under an account lands in forge_creations
// with that account's user_id, so these read the same rows /api/forge/mine and
// the teams connector's list_my_models read. delete_model runs the same
// deleteCreation and CDN purge as DELETE /api/forge-creation, scoped to the
// account (no browser id or manage token is accepted here).
//
// delete_model is financial tier in packages/mcp-policy/src/table.js
// (confirm_delete, preview get_model, bound on id), like delete_avatar: it is
// off until the account turns the assets group's financial tier on, and each
// call needs a fresh get_model preview of the same id and confirm_delete: true.

import {
	deleteCreation,
	getOwnCreation,
	getPublicCreation,
	listOwnCreations,
} from '../_lib/forge-store.js';
import { invalidateCdnPaths, ownerDeleteCdnPaths } from '../_lib/cdn-invalidate.js';
import { logAudit } from '../_lib/audit.js';
import { env } from '../_lib/env.js';
import { originFromReq } from '../_mcp-studio/gpt-forge-client.js';
import { modelPack } from '../_mcp-studio/teams/tools.js';
import { WIDGETS } from '../_mcp-plugin/widgets.js';

const UUID = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const MODEL_ID = {
	type: 'string',
	pattern: UUID,
	description: 'The model id list_my_models returned.',
};

/** The in-chat model viewer every view_model result renders in. */
export const MODEL_WIDGET = WIDGETS.model;

const READ = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: false,
	openWorldHint: false,
};

function text(lines, structured, extra = {}) {
	return {
		content: [{ type: 'text', text: lines.filter(Boolean).join('\n') }],
		structuredContent: structured,
		...extra,
	};
}
function refuse(message, reason) {
	return {
		content: [{ type: 'text', text: message }],
		structuredContent: { ok: false, reason, message },
		isError: true,
	};
}
const iso = (d) => (d instanceof Date ? d.toISOString() : d || null);
const nameOf = (r) => r.title || (r.prompt ? String(r.prompt).slice(0, 120) : 'Model');

function modelRow(base, r) {
	const glb = r.web_glb_url || r.glb_url;
	return {
		id: r.id,
		title: nameOf(r),
		created_at: iso(r.created_at),
		visibility: r.visibility || null,
		poster_url: r.preview_image_url || null,
		...modelPack(base, glb, nameOf(r)),
	};
}

/** A GLB the widget can load: same-origin files as they are, the rest through /api/glb. */
export function viewerGlbUrl(url) {
	const origin = env.APP_ORIGIN;
	return url.startsWith(`${origin}/`) ? url : `${origin}/api/glb?src=${encodeURIComponent(url)}`;
}

async function listMyModels(args, auth, req) {
	const base = originFromReq(req);
	const limit = Math.min(48, Math.max(1, Math.round(Number(args.limit) || 12)));
	const before = typeof args.before === 'string' && args.before ? args.before : undefined;
	if (before && Number.isNaN(Date.parse(before)))
		return refuse(
			'before must be a created_at value from an earlier list_my_models result.',
			'invalid_input',
		);
	let rows;
	try {
		rows = await listOwnCreations({ userId: auth.userId, limit, before });
	} catch {
		return refuse(
			'Your models could not be read right now. Try again in a minute.',
			'unavailable',
		);
	}
	const models = rows.map((r) => modelRow(base, r));
	const next = models.length === limit ? models[models.length - 1].created_at : null;
	if (!models.length) {
		return text(
			[
				before
					? 'No older models.'
					: 'You have no finished models yet. Make one with forge_free, text_to_3d or image_to_3d.',
			],
			{ ok: true, models: [], next_before: null },
		);
	}
	return text(
		[
			`${models.length} of your models, newest first:`,
			...models.map(
				(m, i) =>
					`${i + 1}. ${m.title} (${String(m.created_at).slice(0, 10)}, ${m.visibility || 'private'}) id ${m.id}: ${m.viewer_url}`,
			),
			next ? `More: call list_my_models with before "${next}".` : '',
		],
		{ ok: true, models, next_before: next },
	);
}

async function getModel(args, auth, req) {
	let row;
	try {
		row = await getOwnCreation({ id: args.id, userId: auth.userId });
	} catch {
		return refuse(
			'That model could not be read right now. Try again in a minute.',
			'unavailable',
		);
	}
	if (!row)
		return refuse(
			'You have no finished model with that id. list_my_models shows the ones you have.',
			'not_found',
		);
	const m = modelRow(originFromReq(req), row);
	return text(
		[
			`${m.title} (${String(m.created_at).slice(0, 10)}, ${m.visibility || 'private'}), id ${m.id}`,
			`3D viewer: ${m.viewer_url}`,
			`GLB file: ${m.glb_url}`,
		],
		{ ok: true, model: m },
	);
}

async function deleteModel(args, auth) {
	let removed = null;
	let outcome;
	try {
		outcome = await deleteCreation({
			id: args.id,
			userId: auth.userId,
			onDeleted: (info) => (removed = info),
		});
	} catch {
		outcome = 'error';
	}
	if (outcome === 'not_found')
		return refuse('You have no model with that id, so nothing was deleted.', 'not_found');
	if (outcome !== 'deleted')
		return refuse(
			'The model could not be deleted right now. Nothing was removed; try again shortly.',
			'delete_failed',
		);
	if (removed) {
		// Awaited and bounded, as in api/forge-creation.js; never fails the delete.
		const purge = await invalidateCdnPaths(ownerDeleteCdnPaths(removed)).catch((err) => ({
			status: 'error',
			error: err,
		}));
		if (purge?.status === 'error' || purge?.failed?.length)
			console.warn(
				`[mcp-3d] delete_model ${args.id}: CDN invalidation incomplete`,
				purge.error || purge.failed,
			);
	}
	logAudit({
		userId: auth.userId,
		action: 'delete_model',
		resourceId: args.id,
		meta: { via: 'mcp-3d' },
	});
	return text([`Deleted model ${args.id}, with its files.`], {
		ok: true,
		deleted: true,
		id: args.id,
	});
}

async function viewModel(args, auth, req) {
	let glb = null;
	let title =
		typeof args.title === 'string' && args.title.trim() ? args.title.trim().slice(0, 80) : null;
	if (args.id) {
		let row = null;
		try {
			row =
				(auth?.userId && (await getOwnCreation({ id: args.id, userId: auth.userId }))) ||
				(await getPublicCreation({ id: args.id }));
		} catch {
			return refuse(
				'That model could not be read right now. Try again in a minute.',
				'unavailable',
			);
		}
		if (!row)
			return refuse(
				'No model with that id is yours or public. list_my_models shows yours.',
				'not_found',
			);
		glb = row.web_glb_url || row.glb_url;
		title ||= nameOf(row);
	} else if (typeof args.glb_url === 'string') {
		glb = args.glb_url;
	}
	if (!glb || !/^https:\/\//.test(glb))
		return refuse(
			'Pass id (one of your models, or a public one) or glb_url (a public https link to a .glb or .gltf).',
			'invalid_input',
		);
	title ||= '3D model';
	const pack = modelPack(originFromReq(req), glb, title);
	const modelUrl = viewerGlbUrl(glb);
	return text(
		[
			`Showing ${title} in the 3D viewer. It can be turned, zoomed and downloaded.`,
			`Open it full size: ${pack.viewer_url}`,
		],
		{
			ok: true,
			title,
			model_url: modelUrl,
			viewer_url: pack.viewer_url,
			ar_url: pack.ar_url,
			glb_url: pack.glb_url,
		},
	);
}

/** The tools, in the form sources-3d.js mounts: def (published as is) and run. */
export const SUITE_MODEL_TOOLS = Object.freeze([
	{
		account: true,
		def: {
			name: 'list_my_models',
			title: 'List my models',
			description:
				"Use this when the user asks for a model they made earlier, or what they have made so far. Lists the signed-in account's finished models, newest first, every visibility included (private, unlisted, public), each with its id, viewer, AR and GLB links. Page back with before.",
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				properties: {
					limit: {
						type: 'integer',
						minimum: 1,
						maximum: 48,
						description: 'How many to return (default 12).',
					},
					before: {
						type: 'string',
						maxLength: 40,
						description: 'next_before from an earlier result, to read older models.',
					},
				},
			},
			annotations: READ,
		},
		run: listMyModels,
	},
	{
		account: true,
		def: {
			name: 'get_model',
			title: 'Get one of my models',
			description:
				"One of the signed-in account's models by id: its name, date, visibility, viewer and GLB links. Use this to confirm which model the user means, and before delete_model, which needs this preview of the same id.",
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: ['id'],
				properties: { id: MODEL_ID },
			},
			annotations: READ,
		},
		run: getModel,
	},
	{
		account: true,
		def: {
			name: 'delete_model',
			title: 'Delete one of my models',
			description:
				"Permanently delete one of the signed-in account's models: the model, its files and its share page. It cannot be undone. Use this only when the user clearly asks to remove a model; show them get_model for that id first.",
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				required: ['id'],
				properties: { id: MODEL_ID },
			},
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		run: deleteModel,
	},
	{
		account: false,
		def: {
			name: 'view_model',
			title: 'Show a 3D model',
			description:
				"Use this when the user wants to see a model in the conversation and turn it around. Shows one model in an interactive 3D viewer the user can rotate, zoom and download from: pass id (one of the user's models, or any public three.ws model) or glb_url (any public https .glb or .gltf). To look at a model yourself, call look_at_model instead.",
			inputSchema: {
				type: 'object',
				additionalProperties: false,
				properties: {
					id: {
						type: 'string',
						pattern: UUID,
						description:
							'A three.ws model id, from list_my_models or a generation result.',
					},
					glb_url: {
						type: 'string',
						format: 'uri',
						pattern: '^https://',
						maxLength: 2048,
						description: 'Public https link to a .glb or .gltf file.',
					},
					title: {
						type: 'string',
						maxLength: 80,
						description: 'A name to show under the model.',
					},
				},
			},
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: true,
			},
			_meta: {
				ui: { resourceUri: MODEL_WIDGET.uri },
				'openai/outputTemplate': MODEL_WIDGET.uri,
				'openai/toolInvocation/invoking': 'Opening the model…',
				'openai/toolInvocation/invoked': 'Model ready',
			},
		},
		run: viewModel,
	},
]);
