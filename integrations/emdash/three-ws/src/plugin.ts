// three.ws 3D Forge for EmDash: generate textured 3D models from text, track
// them on an admin page, embed them anywhere, and drive it all from MCP.

import type { SandboxedPlugin } from "emdash/plugin";

import { handleAdmin } from "./admin.js";
import { CRON_BUDGET, sweep } from "./models.js";
import { createInput, createModel, getInput, getModel, listInput, listModels } from "./operations.js";

export const POLL_TASK = "poll-forge";

const plugin = {
	hooks: {
		"plugin:activate": async (_event, ctx) => {
			// One recurring task rather than a one-shot per model: a one-shot is
			// deleted after a successful run, so it cannot safely reschedule itself.
			// The sweep returns at once when nothing is in flight.
			await ctx.cron?.schedule(POLL_TASK, { schedule: "* * * * *" });
		},
		cron: async (event, ctx) => {
			if (event.name !== POLL_TASK) return;
			const scheduled = Date.parse(event.scheduledAt);
			const now = Number.isFinite(scheduled) ? Math.max(Date.now(), scheduled) : Date.now();
			const result = await sweep(ctx, now, CRON_BUDGET);
			if (result.checked > 0) ctx.log.info("three.ws models checked", { ...result });
		},
	},
	routes: {
		admin: {
			handler: async (routeCtx, ctx) => handleAdmin(routeCtx.input, ctx, routeCtx.user?.id),
		},
		"models/create": {
			permission: "media:upload",
			handler: async (routeCtx, ctx) =>
				createModel(ctx, routeCtx.input, { now: Date.now(), userId: routeCtx.user?.id, timeoutMs: 20_000 }),
		},
		"models/get": {
			permission: "media:read",
			handler: async (routeCtx, ctx) => getModel(ctx, routeCtx.input, Date.now()),
		},
		"models/list": {
			permission: "media:read",
			handler: async (routeCtx, ctx) => listModels(ctx, routeCtx.input),
		},
	},
	mcp: {
		tools: {
			generate_3d_model: {
				description:
					"Generate a textured 3D model (GLB) from a text description with three.ws Forge. Returns the model with its status; when status is not done yet, call get_3d_model with the id until it is. A done model has a glbUrl, a viewerUrl and a paste-ready embedHtml iframe. Uses the connected three.ws account's generation quota.",
				route: "models/create",
				input: createInput,
				destructive: true,
			},
			get_3d_model: {
				description:
					"Get one three.ws 3D model by id, checking its progress with three.ws first when a check is due. Status is submitting, generating, done or failed.",
				route: "models/get",
				input: getInput,
			},
			list_3d_models: {
				description: "List the 3D models generated on this site, newest first, optionally filtered by status.",
				route: "models/list",
				input: listInput,
			},
		},
	},
} satisfies SandboxedPlugin;

export default plugin;
