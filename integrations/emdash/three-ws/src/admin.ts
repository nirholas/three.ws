// Block Kit admin page and dashboard widget for the three.ws 3D Forge plugin.
//
// Every interaction rebuilds the whole page from storage, so what the editor
// sees is always the persisted truth. `focus` carries the model whose details
// (preview, embed snippet, links) are open.

import type { PluginContext } from "emdash/plugin";
import { z } from "zod";

import { API_KEYS_URL, FORGE_ORIGIN, TIERS, type Tier } from "./forge.js";
import {
	type ModelRecord,
	type ModelStatus,
	type SweepBudget,
	PROMPT_MAX,
	PROMPT_MIN,
	advanceModel,
	modelStore,
	readSettings,
	sweep,
	toView,
} from "./models.js";
import { createModel } from "./operations.js";

export type Block = Record<string, unknown>;
export interface BlockResponse {
	blocks: Block[];
	toast?: { message: string; type: "success" | "error" | "info" };
}

export const PAGE_PATH = "/models";
export const WIDGET_ID = "recent";
const PAGE_SIZE = 25;
const MAX_ROWS = 100;
/** Page render reads settings (3), the table (1) and the counts (3). */
const PAGE_RENDER_CALLS = 8;
const REFRESH_BUDGET: SweepBudget = { ms: 18_000, calls: 30 - PAGE_RENDER_CALLS - 2 };

const TIER_LABELS: Record<Tier, string> = {
	draft: "Draft (fastest)",
	standard: "Standard",
	high: "High (most detail)",
};

const STATUS_LABELS: Record<ModelStatus, string> = {
	submitting: "Queued",
	generating: "Generating",
	done: "Ready",
	failed: "Failed",
};

const interactionSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("page_load"), page: z.string() }),
	z.object({
		type: z.literal("block_action"),
		action_id: z.string(),
		block_id: z.string().optional(),
		value: z.unknown().optional(),
	}),
	z.object({
		type: z.literal("form_submit"),
		action_id: z.string(),
		block_id: z.string().optional(),
		values: z.record(z.string(), z.unknown()).default({}),
	}),
]);

const pageValueSchema = z.object({
	cursor: z.string().optional(),
	sort: z
		.object({ key: z.string(), dir: z.enum(["asc", "desc"]) })
		.nullable()
		.optional(),
});

interface PageState {
	focus?: string;
	show?: number;
	order?: "asc" | "desc";
}

function relativeEta(seconds: number | undefined): string {
	if (!seconds) return "one to three minutes";
	if (seconds < 90) return `about ${Math.max(10, Math.round(seconds / 10) * 10)} seconds`;
	return `about ${Math.round(seconds / 60)} minutes`;
}

function statusLine(record: ModelRecord): string {
	switch (record.status) {
		case "submitting":
			return record.notice ?? "Sending the prompt to three.ws.";
		case "generating":
			return record.notice ?? `Generating on three.ws. Usually takes ${relativeEta(record.etaSeconds)}.`;
		case "done":
			return "Ready to embed.";
		case "failed":
			return record.error?.message ?? "three.ws could not generate this model.";
	}
}

function connectBlocks(): Block[] {
	return [
		{
			type: "banner",
			variant: "alert",
			title: "Connect your three.ws account",
			description:
				"Paste a three.ws API key to start generating. A free account is enough; the key is stored encrypted and never shown again.",
		},
		{
			type: "form",
			block_id: "connect",
			fields: [
				{
					type: "secret_input",
					action_id: "apiKey",
					label: "three.ws API key",
					placeholder: "sk_live_...",
				},
			],
			submit: { label: "Save key", action_id: "save_key" },
		},
		{
			type: "actions",
			elements: [
				{
					type: "link",
					label: "Create a free API key",
					target: { kind: "external", url: API_KEYS_URL },
					appearance: "primary",
				},
				{ type: "link", label: "All plugin settings", target: { kind: "plugin-settings" } },
			],
		},
	];
}

function generateForm(defaultTier: Tier): Block {
	return {
		type: "form",
		block_id: "generate",
		fields: [
			{
				type: "text_input",
				action_id: "prompt",
				label: "Describe one object",
				placeholder: "A weathered bronze compass with an engraved lid",
				multiline: true,
			},
			{
				type: "select",
				action_id: "tier",
				label: "Quality",
				options: TIERS.map((tier) => ({ label: TIER_LABELS[tier], value: tier })),
				initial_value: defaultTier,
			},
		],
		submit: { label: "Generate 3D model", action_id: "generate" },
	};
}

function rowMenu(id: string, record: ModelRecord): Block {
	const items: Array<{ label: string; value: string }> = [];
	if (record.status === "done") items.push({ label: "Embed code and preview", value: `focus:${id}` });
	if (record.status === "submitting" || record.status === "generating") {
		items.push({ label: "Details", value: `focus:${id}` });
		items.push({ label: "Check now", value: `check:${id}` });
	}
	if (record.status === "failed") {
		items.push({ label: "Details", value: `focus:${id}` });
		items.push({ label: "Generate again", value: `again:${id}` });
	}
	if (record.status === "done") items.push({ label: "Generate a variation", value: `again:${id}` });
	items.push({ label: "Remove from list", value: `remove:${id}` });
	return { type: "menu", action_id: "model", label: "Actions", items };
}

function modelRow(id: string, record: ModelRecord): Record<string, unknown> {
	const view = toView(id, record);
	return {
		prompt: record.prompt,
		status: STATUS_LABELS[record.status],
		tier: record.tier,
		created: record.createdAt,
		open: view.viewerUrl
			? { type: "link", label: "View in 3D", target: { kind: "external", url: view.viewerUrl } }
			: undefined,
		actions: rowMenu(id, record),
	};
}

function detailBlocks(id: string, record: ModelRecord): Block[] {
	const view = toView(id, record);
	const blocks: Block[] = [{ type: "divider" }, { type: "header", text: record.prompt }];
	const image = record.mediaUrl ?? record.previewImageUrl;

	if (record.status !== "done") {
		blocks.push({
			type: "banner",
			variant: record.status === "failed" ? "error" : "default",
			title: STATUS_LABELS[record.status],
			description: statusLine(record),
		});
		if (image) blocks.push({ type: "image", url: image, alt: `Reference render for ${record.prompt}` });
		const actions: Block[] = [];
		if (record.status === "failed") {
			actions.push({ type: "button", label: "Generate again", action_id: "model", value: `again:${id}`, style: "primary" });
		} else {
			actions.push({ type: "button", label: "Check now", action_id: "model", value: `check:${id}`, style: "primary" });
		}
		actions.push({ type: "button", label: "Close", action_id: "close" });
		blocks.push({ type: "actions", elements: actions });
		return blocks;
	}

	const fields: Array<{ label: string; value: string }> = [
		{ label: "Status", value: "Ready" },
		{ label: "Quality", value: TIER_LABELS[record.tier] },
	];
	if (record.backend) fields.push({ label: "Engine", value: record.backend });
	if (record.completedAt) fields.push({ label: "Finished", value: new Date(record.completedAt).toUTCString() });
	fields.push({
		label: "Preview in media library",
		value: record.mediaId ? "Imported" : (record.previewNote ?? "Not imported"),
	});

	const left: Block[] = image
		? [{ type: "image", url: image, alt: `Preview render of ${record.prompt}`, title: "Preview render" }]
		: [{ type: "context", text: "No preview render was returned for this model." }];
	blocks.push({
		type: "columns",
		columns: [left, [{ type: "fields", fields }]],
	});
	if (record.durable === false) {
		blocks.push({
			type: "banner",
			variant: "alert",
			title: "Temporary download link",
			description:
				"three.ws could not move this model into permanent storage, so the link may expire. Generate a variation to get a permanent copy.",
		});
	}
	blocks.push(
		{
			type: "section",
			text: "Paste this into an HTML block or your theme to show an interactive, rotatable model. The viewer is hosted by three.ws and works on any site.",
		},
		{ type: "code", code: view.embedHtml as string, language: "tsx" },
		{
			type: "actions",
			elements: [
				{
					type: "link",
					label: "Open 3D viewer",
					target: { kind: "external", url: view.viewerUrl as string },
					appearance: "primary",
				},
				{ type: "link", label: "Download GLB", target: { kind: "external", url: view.glbUrl as string } },
				{
					type: "link",
					label: "Edit in three.ws",
					target: { kind: "external", url: `${FORGE_ORIGIN}/app#model=${encodeURIComponent(view.glbUrl as string)}` },
				},
				{ type: "button", label: "Close", action_id: "close" },
			],
		},
	);
	return blocks;
}

async function counts(ctx: PluginContext): Promise<Record<"inFlight" | "done" | "failed", number>> {
	const store = modelStore(ctx);
	const [inFlight, done, failed] = await Promise.all([
		store.count({ status: { in: ["submitting", "generating"] } }),
		store.count({ status: "done" }),
		store.count({ status: "failed" }),
	]);
	return { inFlight, done, failed };
}

export async function buildPage(ctx: PluginContext, state: PageState = {}): Promise<BlockResponse> {
	const settings = await readSettings(ctx);
	const store = modelStore(ctx);
	const show = Math.min(Math.max(state.show ?? PAGE_SIZE, PAGE_SIZE), MAX_ROWS);
	const [list, totals, focused] = await Promise.all([
		store.query({ orderBy: { createdAt: state.order ?? "desc" }, limit: show }),
		counts(ctx),
		state.focus ? store.get(state.focus) : Promise.resolve(null),
	]);

	const blocks: Block[] = [
		{ type: "header", text: "three.ws 3D Forge" },
		{
			type: "context",
			text: "Describe an object and three.ws turns it into a textured, rotatable 3D model (GLB). Models are hosted on three.ws; each preview render is saved to your media library.",
		},
	];

	if (!settings.apiKey) {
		blocks.push(...connectBlocks());
	} else {
		blocks.push(generateForm(settings.defaultTier));
	}

	const total = totals.inFlight + totals.done + totals.failed;
	if (total > 0) {
		blocks.push({
			type: "stats",
			items: [
				{ label: "Ready", value: String(totals.done) },
				{ label: "Generating", value: String(totals.inFlight) },
				{ label: "Failed", value: String(totals.failed) },
			],
		});
	}

	if (focused && state.focus) blocks.push(...detailBlocks(state.focus, focused));

	blocks.push({ type: "divider" });
	if (list.items.length === 0) {
		blocks.push({
			type: "empty",
			title: "No 3D models yet",
			description: settings.apiKey
				? "Describe one object above, like a ceramic teapot or a vintage camera, and press Generate. Draft quality usually finishes in one to three minutes."
				: "Save your three.ws API key above, then describe an object to generate your first model.",
			size: "base",
		});
	} else {
		blocks.push({
			type: "section",
			text: `**Your models** (${total})`,
			accessory:
				totals.inFlight > 0
					? { type: "button", label: "Check progress", action_id: "refresh" }
					: { type: "button", label: "Refresh", action_id: "refresh" },
		});
		const hasMore = list.hasMore && show < MAX_ROWS;
		blocks.push({
			type: "table",
			block_id: "models",
			columns: [
				{ key: "prompt", label: "Prompt" },
				{ key: "status", label: "Status", format: "badge" },
				{ key: "tier", label: "Quality" },
				{ key: "created", label: "Created", format: "relative_time", sortable: true },
				{ key: "open", label: "Model", format: "element" },
				{ key: "actions", label: "", format: "element" },
			],
			rows: list.items.map((item) => modelRow(item.id, item.data)),
			page_action_id: "models_page",
			...(hasMore ? { next_cursor: `show:${show + PAGE_SIZE}` } : {}),
			empty_text: "No models yet.",
		});
		if (list.hasMore && show >= MAX_ROWS) {
			blocks.push({ type: "context", text: `Showing the ${MAX_ROWS} most recent models.` });
		}
		if (totals.inFlight > 0) {
			blocks.push({
				type: "context",
				text: "Generating models are checked every minute in the background. Press Check progress to update now.",
			});
		}
	}

	return { blocks };
}

export async function buildWidget(ctx: PluginContext): Promise<BlockResponse> {
	const settings = await readSettings(ctx);
	if (!settings.apiKey) {
		return {
			blocks: [
				{ type: "context", text: "Connect a three.ws API key to generate 3D models from text." },
				{
					type: "actions",
					elements: [
						{ type: "link", label: "Set up", target: { kind: "plugin-page", path: PAGE_PATH }, appearance: "primary" },
					],
				},
			],
		};
	}
	const store = modelStore(ctx);
	const [totals, latest] = await Promise.all([
		counts(ctx),
		store.query({ where: { status: "done" }, orderBy: { createdAt: "desc" }, limit: 1 }),
	]);
	const blocks: Block[] = [
		{
			type: "stats",
			items: [
				{ label: "Ready", value: String(totals.done) },
				{ label: "Generating", value: String(totals.inFlight) },
			],
		},
	];
	const newest = latest.items[0];
	const image = newest ? (newest.data.mediaUrl ?? newest.data.previewImageUrl) : undefined;
	if (newest && image) {
		blocks.push({ type: "image", url: image, alt: `Preview render of ${newest.data.prompt}`, title: newest.data.prompt });
	}
	blocks.push({
		type: "actions",
		elements: [
			{ type: "link", label: "Generate a 3D model", target: { kind: "plugin-page", path: PAGE_PATH }, appearance: "primary" },
		],
	});
	return { blocks };
}

function withToast(page: BlockResponse, message: string, type: "success" | "error" | "info"): BlockResponse {
	return { ...page, toast: { message, type } };
}

function parseModelAction(value: unknown): { verb: string; id: string } | null {
	if (typeof value !== "string") return null;
	const match = /^(focus|check|again|remove):([0-9a-f-]{36})$/.exec(value);
	return match ? { verb: match[1]!, id: match[2]! } : null;
}

/** The admin route: dispatches every Block Kit interaction for the page and the widget. */
export async function handleAdmin(
	input: unknown,
	ctx: PluginContext,
	userId: string | undefined,
): Promise<BlockResponse> {
	const parsed = interactionSchema.safeParse(input);
	if (!parsed.success) return buildPage(ctx);
	const interaction = parsed.data;
	const now = Date.now();

	if (interaction.type === "page_load") {
		if (interaction.page === `widget:${WIDGET_ID}`) return buildWidget(ctx);
		return buildPage(ctx);
	}

	if (interaction.type === "form_submit" && interaction.action_id === "save_key") {
		const key = typeof interaction.values.apiKey === "string" ? interaction.values.apiKey.trim() : "";
		if (!/^sk_(live|test)_[A-Za-z0-9_-]{8,}$/.test(key)) {
			return withToast(await buildPage(ctx), "That does not look like a three.ws API key. Keys start with sk_live_.", "error");
		}
		await ctx.settings.set("apiKey", key);
		return withToast(await buildPage(ctx), "API key saved. Describe an object to generate your first model.", "success");
	}

	if (interaction.type === "form_submit" && interaction.action_id === "generate") {
		const prompt = typeof interaction.values.prompt === "string" ? interaction.values.prompt : "";
		const tierValue = interaction.values.tier;
		const tier = TIERS.includes(tierValue as Tier) ? (tierValue as Tier) : undefined;
		const result = await createModel(ctx, { prompt, tier }, { now, userId, timeoutMs: 20_000 });
		if (!result.ok) return withToast(await buildPage(ctx), result.message, "error");
		const view = result.model;
		const page = await buildPage(ctx, { focus: view.id });
		if (view.status === "done") return withToast(page, "Your 3D model is ready.", "success");
		if (view.status === "failed") return withToast(page, view.error?.message ?? "three.ws could not generate this model.", "error");
		return withToast(page, `Generating. Usually takes ${relativeEta(view.etaSeconds)}.`, "info");
	}

	if (interaction.type === "block_action") {
		switch (interaction.action_id) {
			case "refresh": {
				const result = await sweep(ctx, now, REFRESH_BUDGET);
				const page = await buildPage(ctx);
				if (result.done > 0) return withToast(page, `${result.done} model${result.done === 1 ? "" : "s"} ready.`, "success");
				if (result.failed > 0) return withToast(page, `${result.failed} model${result.failed === 1 ? "" : "s"} failed.`, "error");
				return page;
			}
			case "close":
				return buildPage(ctx);
			case "models_page": {
				const value = pageValueSchema.safeParse(interaction.value ?? {});
				const show = value.success && value.data.cursor?.startsWith("show:") ? Number(value.data.cursor.slice(5)) : undefined;
				const sort = value.success ? value.data.sort : undefined;
				return buildPage(ctx, {
					show: Number.isFinite(show) ? show : undefined,
					order: sort?.key === "created" ? sort.dir : undefined,
				});
			}
			case "model": {
				const action = parseModelAction(interaction.value);
				if (!action) return buildPage(ctx);
				const store = modelStore(ctx);
				const record = await store.get(action.id);
				if (!record) return withToast(await buildPage(ctx), "That model was already removed.", "info");

				if (action.verb === "focus") return buildPage(ctx, { focus: action.id });
				if (action.verb === "remove") {
					await store.delete(action.id);
					return withToast(
						await buildPage(ctx),
						record.mediaId ? "Removed from the list. The preview image stays in your media library." : "Removed from the list.",
						"success",
					);
				}
				if (action.verb === "check") {
					const settings = await readSettings(ctx);
					const next = await advanceModel(ctx, action.id, settings, { now, timeoutMs: 15_000 });
					const page = await buildPage(ctx, { focus: action.id });
					if (next?.status === "done") return withToast(page, "Your 3D model is ready.", "success");
					if (next?.status === "failed") return withToast(page, next.error?.message ?? "Generation failed.", "error");
					return withToast(page, next ? statusLine(next) : "Still generating.", "info");
				}
				if (action.verb === "again") {
					const result = await createModel(ctx, { prompt: record.prompt, tier: record.tier }, { now, userId, timeoutMs: 20_000 });
					if (!result.ok) return withToast(await buildPage(ctx), result.message, "error");
					return withToast(await buildPage(ctx, { focus: result.model.id }), "Generating a new version.", "info");
				}
				return buildPage(ctx);
			}
		}
	}

	return buildPage(ctx);
}

export const PROMPT_HINT = `Describe one object in ${PROMPT_MIN} to ${PROMPT_MAX} characters.`;
