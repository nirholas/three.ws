// The operations behind the JSON routes, the MCP tools and the admin page.
// Each returns a stable `{ ok }` envelope instead of throwing, so an MCP
// client or a script can branch on `error` without parsing prose.

import type { PluginContext } from "emdash/plugin";
import { z } from "zod";

import { API_KEYS_URL, TIERS, type Tier } from "./forge.js";
import {
	IN_FLIGHT,
	type ModelStatus,
	type ModelView,
	PROMPT_MAX,
	PROMPT_MIN,
	advanceModel,
	isDue,
	modelStore,
	newModelId,
	newRecord,
	readSettings,
	toView,
} from "./models.js";

export type Failure = { ok: false; error: string; message: string };
export type Result<T> = ({ ok: true } & T) | Failure;

export const createInput = z.object({
	prompt: z
		.string()
		.trim()
		.min(PROMPT_MIN, `Describe the object in at least ${PROMPT_MIN} characters.`)
		.max(PROMPT_MAX, `Keep the description under ${PROMPT_MAX} characters.`)
		.describe("One object to generate, for example 'a weathered bronze compass with an engraved lid'."),
	tier: z
		.enum(TIERS as [Tier, ...Tier[]])
		.optional()
		.describe("draft is fastest (usually one to three minutes), high has the most detail. Defaults to the site setting."),
});

export const getInput = z.object({
	id: z.string().uuid().describe("The model id returned by generate_3d_model or list_3d_models."),
});

export const listInput = z.object({
	status: z
		.enum(["generating", "done", "failed"])
		.optional()
		.describe("Only models in this state. generating includes models still queued."),
	limit: z.number().int().min(1).max(100).optional().describe("How many to return, newest first. Default 20."),
	cursor: z.string().optional().describe("The cursor from a previous page."),
});

function invalid(error: z.ZodError): Failure {
	return { ok: false, error: "invalid_input", message: error.issues.map((issue) => issue.message).join(" ") };
}

export interface CreateOptions {
	now: number;
	userId?: string;
	/** Budget for the first submit. The cron finishes whatever this call does not. */
	timeoutMs: number;
}

/**
 * Store a new model and submit it once. A slow or refused submit still returns
 * the stored model: the cron retries it with the same Idempotency-Key.
 */
export async function createModel(
	ctx: PluginContext,
	input: unknown,
	options: CreateOptions,
): Promise<Result<{ model: ModelView }>> {
	const parsed = createInput.safeParse(input);
	if (!parsed.success) return invalid(parsed.error);
	const settings = await readSettings(ctx);
	if (!settings.apiKey) {
		return {
			ok: false,
			error: "not_connected",
			message: `Save a three.ws API key in the plugin settings first. Create a free key at ${API_KEYS_URL}.`,
		};
	}
	const id = newModelId();
	const record = newRecord(parsed.data.prompt, parsed.data.tier ?? settings.defaultTier, options.now, options.userId);
	await modelStore(ctx).put(id, record);
	const next = await advanceModel(ctx, id, settings, { now: options.now, timeoutMs: options.timeoutMs });
	return { ok: true, model: toView(id, next ?? record) };
}

/** Read one model, advancing it first when a check is due. */
export async function getModel(
	ctx: PluginContext,
	input: unknown,
	now: number,
): Promise<Result<{ model: ModelView }>> {
	const parsed = getInput.safeParse(input);
	if (!parsed.success) return invalid(parsed.error);
	const store = modelStore(ctx);
	const record = await store.get(parsed.data.id);
	if (!record) return { ok: false, error: "not_found", message: "No 3D model with that id." };
	if (!isDue(record, now)) return { ok: true, model: toView(parsed.data.id, record) };
	const settings = await readSettings(ctx);
	const next = await advanceModel(ctx, parsed.data.id, settings, { now, timeoutMs: 15_000 });
	return { ok: true, model: toView(parsed.data.id, next ?? record) };
}

export async function listModels(
	ctx: PluginContext,
	input: unknown,
): Promise<Result<{ models: ModelView[]; cursor?: string }>> {
	const parsed = listInput.safeParse(input ?? {});
	if (!parsed.success) return invalid(parsed.error);
	const { status, limit = 20, cursor } = parsed.data;
	const where: Record<string, unknown> | undefined =
		status === "generating"
			? { status: { in: [...IN_FLIGHT] } }
			: status
				? { status: status satisfies ModelStatus }
				: undefined;
	const page = await modelStore(ctx).query({ where, orderBy: { createdAt: "desc" }, limit, cursor });
	return {
		ok: true,
		models: page.items.map((item) => toView(item.id, item.data)),
		...(page.hasMore && page.cursor ? { cursor: page.cursor } : {}),
	};
}
