// The model lifecycle: create a record, submit it to three.ws Forge, poll the
// job, and finalize the result (durable GLB URL, embed snippet and, when
// enabled, the preview render imported into the EmDash media library).
//
//   submitting  waiting for Forge to accept the job (retried with the same
//               Idempotency-Key, so a slow or lost answer never double-generates)
//   generating  Forge accepted the job; polled until it finishes
//   done        the GLB is hosted on three.ws and ready to embed
//   failed      Forge refused for good, or the job ran out of time

import type { PluginContext } from "emdash/plugin";

import {
	FORGE_HOST,
	type ForgeOutcome,
	type Tier,
	embedHtml,
	isForgeUrl,
	pollModel,
	submitModel,
	viewerUrl,
	withDeadline,
} from "./forge.js";

export type ModelStatus = "submitting" | "generating" | "done" | "failed";
export const IN_FLIGHT: readonly ModelStatus[] = ["submitting", "generating"];

export interface ModelRecord {
	prompt: string;
	tier: Tier;
	status: ModelStatus;
	createdAt: string;
	updatedAt: string;
	/** Attempts made against Forge so far (submits plus polls that needed a retry). */
	attempts: number;
	/** When the next submit or poll may run. Absent means now. */
	nextAttemptAt?: string;
	jobId?: string;
	forgeStatus?: string;
	backend?: string;
	etaSeconds?: number;
	glbUrl?: string;
	/** False while three.ws still serves a short-lived provider URL. */
	durable?: boolean;
	durableChecks?: number;
	previewImageUrl?: string;
	mediaId?: string;
	mediaUrl?: string;
	previewNote?: string;
	/** Last transient refusal, shown while the model waits to retry. */
	notice?: string;
	error?: { code: string; message: string };
	createdBy?: string;
	completedAt?: string;
}

export interface ModelView {
	id: string;
	prompt: string;
	tier: Tier;
	status: ModelStatus;
	createdAt: string;
	updatedAt: string;
	completedAt?: string;
	backend?: string;
	etaSeconds?: number;
	notice?: string;
	error?: { code: string; message: string };
	glbUrl?: string;
	viewerUrl?: string;
	embedHtml?: string;
	previewImageUrl?: string;
	previewMediaId?: string;
	previewMediaUrl?: string;
}

interface Versioned<T> {
	value: T;
	revision: string;
}

/** The slice of a storage collection the lifecycle uses. */
export interface ModelStore {
	get(id: string): Promise<ModelRecord | null>;
	put(id: string, data: ModelRecord): Promise<void>;
	delete(id: string): Promise<boolean>;
	getVersioned(id: string): Promise<Versioned<ModelRecord> | null>;
	compareAndSet(
		id: string,
		expectedRevision: string | null,
		data: ModelRecord,
	): Promise<{ applied: true; revision: string } | { applied: false }>;
	query(options?: {
		where?: Record<string, unknown>;
		orderBy?: Record<string, "asc" | "desc">;
		limit?: number;
		cursor?: string;
	}): Promise<{ items: Array<{ id: string; data: ModelRecord }>; cursor?: string; hasMore: boolean }>;
	count(where?: Record<string, unknown>): Promise<number>;
}

export function modelStore(ctx: PluginContext): ModelStore {
	const store = ctx.storage.models;
	if (!store) throw new Error("The models storage collection is not declared.");
	return store as unknown as ModelStore;
}

export const PROMPT_MIN = 3;
export const PROMPT_MAX = 500;
/** A job that has not finished in this long is failed rather than polled forever. */
export const MAX_JOB_AGE_MS = 2 * 60 * 60 * 1000;
/** How often a non-durable "done" answer is re-polled before it is accepted as is. */
const MAX_DURABLE_CHECKS = 3;
const MAX_PREVIEW_BYTES = 10 * 1024 * 1024;
const PREVIEW_TYPES: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
};

export interface Settings {
	apiKey: string | null;
	defaultTier: Tier;
	importPreview: boolean;
}

export async function readSettings(ctx: PluginContext): Promise<Settings> {
	const [apiKey, defaultTier, importPreview] = await Promise.all([
		ctx.settings.get<string>("apiKey"),
		ctx.settings.get<string>("defaultTier"),
		ctx.settings.get<boolean>("importPreview"),
	]);
	const key = typeof apiKey === "string" && apiKey.trim() ? apiKey.trim() : null;
	return {
		apiKey: key,
		defaultTier: defaultTier === "standard" || defaultTier === "high" ? defaultTier : "draft",
		importPreview: importPreview !== false,
	};
}

export function toView(id: string, record: ModelRecord): ModelView {
	const ready = record.status === "done" && record.glbUrl;
	return {
		id,
		prompt: record.prompt,
		tier: record.tier,
		status: record.status,
		createdAt: record.createdAt,
		updatedAt: record.updatedAt,
		completedAt: record.completedAt,
		backend: record.backend,
		etaSeconds: record.status === "done" ? undefined : record.etaSeconds,
		notice: record.status === "done" ? undefined : record.notice,
		error: record.error,
		glbUrl: ready ? record.glbUrl : undefined,
		viewerUrl: ready ? viewerUrl(record.glbUrl as string) : undefined,
		embedHtml: ready ? embedHtml(record.glbUrl as string, record.prompt) : undefined,
		previewImageUrl: record.previewImageUrl,
		previewMediaId: record.mediaId,
		previewMediaUrl: record.mediaUrl,
	};
}

export function newModelId(): string {
	return crypto.randomUUID();
}

export function newRecord(prompt: string, tier: Tier, now: number, createdBy?: string): ModelRecord {
	const at = new Date(now).toISOString();
	return {
		prompt,
		tier,
		status: "submitting",
		createdAt: at,
		updatedAt: at,
		attempts: 0,
		createdBy,
	};
}

export function isDue(record: ModelRecord, now: number): boolean {
	if (!IN_FLIGHT.includes(record.status)) return false;
	return !record.nextAttemptAt || Date.parse(record.nextAttemptAt) <= now;
}

function slugify(value: string): string {
	const slug = value
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48)
		.replace(/-+$/g, "");
	return slug || "model";
}

/**
 * Apply one Forge outcome to a record. Pure, so every transition is tested
 * without a network.
 */
export function applyOutcome(record: ModelRecord, outcome: ForgeOutcome, now: number): ModelRecord {
	const at = new Date(now).toISOString();
	const next: ModelRecord = { ...record, updatedAt: at };
	delete next.nextAttemptAt;

	switch (outcome.kind) {
		case "done": {
			next.backend = outcome.backend ?? next.backend;
			next.previewImageUrl = outcome.previewImageUrl ?? next.previewImageUrl;
			if (outcome.jobId) next.jobId = outcome.jobId;
			const checks = (record.durableChecks ?? 0) + 1;
			if (!outcome.durable && next.jobId && checks < MAX_DURABLE_CHECKS) {
				// three.ws copies the mesh into its own storage on poll; a failed copy
				// is retried on the next poll, so give it another pass before settling
				// for the provider link (which expires).
				next.status = "generating";
				next.durableChecks = checks;
				next.notice = "three.ws is moving the finished model into permanent storage.";
				next.nextAttemptAt = new Date(now + 30_000).toISOString();
				return next;
			}
			next.status = "done";
			next.glbUrl = outcome.glbUrl;
			next.durable = outcome.durable;
			next.durableChecks = checks;
			next.completedAt = at;
			delete next.notice;
			delete next.error;
			delete next.etaSeconds;
			return next;
		}
		case "pending":
			next.status = "generating";
			next.jobId = outcome.jobId;
			next.forgeStatus = outcome.status;
			next.backend = outcome.backend ?? next.backend;
			next.previewImageUrl = outcome.previewImageUrl ?? next.previewImageUrl;
			next.etaSeconds = outcome.etaSeconds ?? next.etaSeconds;
			delete next.notice;
			return next;
		case "retry":
			next.attempts = record.attempts + 1;
			next.notice = outcome.quota
				? `Daily generation limit reached on this three.ws account. Resumes ${outcome.until ?? "tomorrow"}.`
				: outcome.message;
			next.nextAttemptAt = new Date(now + outcome.retryAfterS * 1000).toISOString();
			return next;
		case "fatal":
			next.status = "failed";
			next.error = { code: outcome.code, message: outcome.message };
			delete next.notice;
			return next;
	}
}

export interface AdvanceOptions {
	now: number;
	/** Upper bound for the Forge call itself. */
	timeoutMs: number;
}

/**
 * Run one submit or poll for an in-flight record and persist the result.
 * Writes use compare-and-set, so a cron tick and an admin refresh racing on the
 * same model never clobber each other: the loser re-reads and keeps the winner.
 */
export async function advanceModel(
	ctx: PluginContext,
	id: string,
	settings: Settings,
	options: AdvanceOptions,
): Promise<ModelRecord | null> {
	const store = modelStore(ctx);
	const current = await store.getVersioned(id);
	if (!current) return null;
	const record = current.value;
	if (!IN_FLIGHT.includes(record.status)) return record;

	let next: ModelRecord;
	if (Date.parse(record.createdAt) + MAX_JOB_AGE_MS <= options.now) {
		next = applyOutcome(
			record,
			{
				kind: "fatal",
				code: "timed_out",
				message: "three.ws did not finish this model within 2 hours. Generate it again.",
			},
			options.now,
		);
	} else if (!settings.apiKey) {
		next = applyOutcome(
			record,
			{
				kind: "retry",
				code: "no_api_key",
				message: "Add a three.ws API key in the plugin settings to continue.",
				retryAfterS: 300,
			},
			options.now,
		);
	} else {
		const outcome =
			record.status === "submitting" || !record.jobId
				? await submitModel(ctx.http!, settings.apiKey, { id, prompt: record.prompt, tier: record.tier }, options.timeoutMs)
				: await pollModel(ctx.http!, settings.apiKey, record.jobId, options.timeoutMs);
		next = applyOutcome(record, outcome, options.now);
		if (outcome.kind === "fatal") {
			ctx.log.warn("three.ws refused a model", { id, code: outcome.code });
		}
	}

	const written = await store.compareAndSet(id, current.revision, next);
	if (!written.applied) return store.get(id);

	if (next.status === "done" && settings.importPreview && !next.mediaId && next.previewImageUrl) {
		return importPreview(ctx, id, next);
	}
	return next;
}

/**
 * Copy the preview render into the media library so editors can use it as a
 * poster or a fallback image. The GLB itself stays on three.ws: EmDash's media
 * library accepts images, video, audio and PDF, not 3D models. A failed import
 * never fails the model; the note explains it on the admin page.
 */
export async function importPreview(
	ctx: PluginContext,
	id: string,
	record: ModelRecord,
): Promise<ModelRecord> {
	const store = modelStore(ctx);
	const url = record.previewImageUrl as string;
	let note: string | undefined;
	let uploaded: { mediaId: string; url: string } | undefined;

	const media = ctx.media as
		| { upload?: (name: string, type: string, bytes: ArrayBuffer) => Promise<{ mediaId: string; url: string }> }
		| undefined;

	if (!isForgeUrl(url)) {
		note = `The preview is hosted outside ${FORGE_HOST}, so it was not imported.`;
	} else if (!media?.upload) {
		note = "This site did not grant the plugin media access, so the preview was not imported.";
	} else {
		try {
			const response = await withDeadline(ctx.http!.fetch(url), 15_000);
			const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
			const ext = PREVIEW_TYPES[type];
			if (!response.ok) {
				note = `Downloading the preview answered HTTP ${response.status}.`;
			} else if (!ext) {
				note = `The preview is ${type || "an unknown type"}, not PNG, JPEG or WebP.`;
			} else {
				const bytes = await response.arrayBuffer();
				if (bytes.byteLength === 0 || bytes.byteLength > MAX_PREVIEW_BYTES) {
					note = "The preview image was empty or larger than 10 MB.";
				} else {
					uploaded = await media.upload(`three-ws-${slugify(record.prompt)}.${ext}`, type, bytes);
				}
			}
		} catch (err) {
			note = `The preview could not be imported: ${err instanceof Error ? err.message : String(err)}`;
		}
	}

	if (note) ctx.log.warn("three.ws preview import skipped", { id, note });

	for (let attempt = 0; attempt < 3; attempt++) {
		const current = await store.getVersioned(id);
		if (!current) return record;
		if (current.value.mediaId) return current.value;
		const next: ModelRecord = {
			...current.value,
			...(uploaded ? { mediaId: uploaded.mediaId, mediaUrl: uploaded.url } : {}),
			previewNote: uploaded ? undefined : note,
		};
		if (uploaded) delete next.previewNote;
		const written = await store.compareAndSet(id, current.revision, next);
		if (written.applied) return next;
	}
	return (await store.get(id)) ?? record;
}

export interface SweepResult {
	checked: number;
	done: number;
	failed: number;
	waiting: number;
}

export interface SweepBudget {
	/** Wall-clock budget, kept under the sandbox's 30-second limit. */
	ms: number;
	/**
	 * Bridge calls this sweep may make. On Cloudflare every storage, settings,
	 * media and fetch call is a subrequest, capped at 30 per invocation.
	 */
	calls: number;
}

export const CRON_BUDGET: SweepBudget = { ms: 22_000, calls: 28 };
/** Calls one advance can make: read, Forge, write, then preview fetch, upload, read, write. */
const ADVANCE_COST = 7;
/** The sweep's own reads: the in-flight query and three settings. */
const SWEEP_SETUP_COST = 4;

/**
 * Advance every due in-flight model, oldest first, within the time and call
 * budget. Models left over are picked up by the next minute's tick.
 */
export async function sweep(ctx: PluginContext, now: number, budget: SweepBudget = CRON_BUDGET): Promise<SweepResult> {
	const result: SweepResult = { checked: 0, done: 0, failed: 0, waiting: 0 };
	if (budget.calls < SWEEP_SETUP_COST + ADVANCE_COST) return result;
	const store = modelStore(ctx);
	const inFlight = await store.query({
		where: { status: { in: [...IN_FLIGHT] } },
		orderBy: { createdAt: "asc" },
		limit: 50,
	});
	if (inFlight.items.length === 0) return result;

	const settings = await readSettings(ctx);
	const started = Date.now();
	let calls = SWEEP_SETUP_COST;
	for (const item of inFlight.items) {
		if (!isDue(item.data, now)) {
			result.waiting++;
			continue;
		}
		const remaining = budget.ms - (Date.now() - started);
		if (remaining < 3_000 || calls + ADVANCE_COST > budget.calls) {
			result.waiting++;
			continue;
		}
		calls += ADVANCE_COST;
		const next = await advanceModel(ctx, item.id, settings, {
			now,
			timeoutMs: Math.min(item.data.status === "submitting" ? 20_000 : 10_000, remaining - 1_000),
		});
		result.checked++;
		if (next?.status === "done") result.done++;
		else if (next?.status === "failed") result.failed++;
		else result.waiting++;
	}
	return result;
}
