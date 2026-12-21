// three.ws 3D Studio (free) — JSON-RPC dispatcher.
//
// A slim, payment-free MCP dispatcher for the free studio server. It mirrors the
// shared api/_lib/mcp-dispatch.js core (method routing, Ajv arg validation,
// usage accounting, error sanitizing) but ALSO serves the Apps SDK UI resource
// (resources/list + resources/read for the ui:// widget), which the shared core
// stubs out. There is no payment path here: no tool costs anything. Making or
// rigging a model needs a three.ws account (the forge refuses anonymous
// creation, api/_lib/creator-account.js), so the tools in CREATOR_TOOL_NAMES
// answer an anonymous call with a sign-in result (../_mcp/creator-gate.js) and
// forward a signed-in caller's account to the forge. An OAuth grant the person
// made read-only (avatars:write unticked) still reaches the account reads in
// CREATOR_READS, and every other creator tool answers it with a step-up result.
// Job status, the catalog, docs and persona playback stay open.

import { recordEvent, logger } from '../_lib/usage.js';
import { madeModelUrl, usageClientLabel } from './usage-tags.js';
import { sanitizeToolError } from '../_lib/mcp-error-sanitize.js';
import { agentFailure, thrownFailure } from './agent-failure.js';
import { originFromReq } from './gpt-forge-client.js';
import { TOOL_CATALOG, TOOLS } from './tools.js';
import { PERSONA_TOOL_CATALOG, PERSONA_TOOLS } from './persona-tools.js';
import { CATALOG_TOOL_CATALOG, CATALOG_TOOLS } from './catalog-tools.js';
import { JOB_TOOL_CATALOG, JOB_TOOLS } from './job-tools.js';
import { PANO_TOOL_CATALOG, PANO_TOOLS } from './pano-tools.js';
import { WORKFLOW_TOOL_CATALOG, WORKFLOW_TOOLS } from './workflow-tools.js';
import { finishCall, gateCall, listForRequest } from '../_mcp/policy.js';
import { accountToolCatalog, callAccountTool, isAccountTool } from './account-tools.js';
import { studioOrigin } from './install-token.js';
import { handlePromptMethod, PROMPT_CAPABILITIES } from '../_mcp/prompts.js';
import {
	CREATOR_SECURITY_SCHEMES,
	OPEN_SECURITY_SCHEMES,
	creatorForgeAuth,
	signInToolResult,
	writeScopeMissing,
	writeScopeToolResult,
} from '../_mcp/creator-gate.js';
import { IP_POLICY } from './connect-page.js';

// The @three-ws/mcp-policy server id for the free studio.
const POLICY_SERVER = 'threews-3d-studio-free';
import {
	COMPONENT_HTML,
	COMPONENT_URI,
	COMPONENT_MIME,
	componentCsp,
	PERSONA_COMPONENT_HTML,
	PERSONA_COMPONENT_URI,
	personaComponentCsp,
} from './component.js';

export const PROTOCOL_VERSION = '2025-06-18';

const SERVER_INFO = { name: 'three-ws-3d-studio-free', version: '1.0.1' };

const BASE_INSTRUCTIONS = [
	'three.ws 3D Studio turns a text prompt or an image into an interactive, downloadable 3D model (GLB).',
	'Making, rigging, refining or rendering a model needs a free three.ws account: sign this connector in with OAuth,',
	'or send a three.ws API key as the bearer. Job status, the catalog and the docs work without an account.',
	'When a tool answers sign_in_required, no model was made: stop and reply to the person before doing anything else.',
	'Give them its sign_in_url (a page with the sign-in steps for each app) and what a free account unlocks, then let',
	'them choose: sign in so you can try again, a ready-made catalog model, or something else. Never send them the',
	'?auth=oauth server URL as a page. Do not build a stand-in yourself (a script, OpenSCAD, primitives, a web page or',
	'another tool) unless they pick it: it is a different and much rougher thing than a three.ws model and spends their',
	'time and money, so offer it in one sentence and build it only after they say yes. Do not say an account is',
	'connected until a call succeeds signed in. Use the free "draft" tier unless the person asks for more detail.',
	'forge_free(prompt) generates a model from text; text_to_avatar and mesh_forge generate an avatar or art-directed',
	'mesh from text or a reference image; rig_mesh(glb_url) makes a static model animation-ready; forge_avatar does',
	'generate + rig in one step. Each result includes a glbUrl and a viewerUrl and renders inline in a 3D viewer widget.',
	'Every model result also carries four plain links, stated in its first text lines:',
	'viewer_url (opens in any browser), glb_url (the file), poster_png_url (a rendered PNG) and embed_html (paste-ready).',
	'When the person wants to post or share a model, give them viewer_url: its link card shows that model.',
	'refine_model(glb_url, instruction) iterates on a generated model in plain language ("make it metallic") and keeps',
	'a version lineage you can branch or revert. If a result comes back with status "pending", the model is still',
	'rendering: call check_job(job_id) after the suggested wait to collect it.',
	IP_POLICY,
];

// ChatGPT drops a tool call still open at 60 s, and a generation takes one to
// four minutes, so on that surface every call answers inside CHATGPT_CALL_BUDGET_MS
// with either the model or a pending job the viewer widget keeps polling.
const CHATGPT_INSTRUCTIONS = [
	'In ChatGPT the inline viewer collects a pending job by itself and shows the model when it lands, so tell the',
	'user it is rendering and do not loop on check_job; call check_job only when the user asks about the job.',
];

// 40 s of work, leaving headroom under the host's 60 s limit for a submit that
// needs its guaranteed floor (gpt-forge-client.js SUBMIT_FLOOR_MS) and the
// response's own trip back through ChatGPT.
export const CHATGPT_CALL_BUDGET_MS = 40_000;

// Grok Bot and the xAI Responses API call MCP tools from xAI's cloud, render no
// widget, and give no published tool-call timeout. Grok Bot runs tasks
// unattended for as long as they take, so on that surface a slow render comes
// back as a pending job inside GROK_CALL_BUDGET_MS and the model is told to keep
// collecting it, then hand the user links, since nothing renders inline.
const GROK_INSTRUCTIONS = [
	'Nothing renders inline in Grok, so always give the user the viewerUrl (an interactive 3D viewer that opens in any',
	'browser) and the glbUrl (the downloadable model); poster_png_url is a picture of it to attach or show, and',
	'embed_html puts it on a web page. A pending result is normal: wait the suggested seconds, then call',
	'get_job(job_id) again until it is done, and keep going without asking the user; a Grok Bot task should finish',
	'with the finished model, not the pending handle. On a scheduled or retried task, pass the same idempotency_key',
	'(the task id works) so a retry picks up the model the first run started. To give yourself a body, forge_avatar a character, then',
	'create_agent_persona(glb_url, name) and share its embed_url; persona_say makes that body speak your reply and',
	'returns an embed_url that plays it.',
];

// The same headroom as ChatGPT: a call that outlives an unpublished host
// timeout is lost work, while a pending handle costs one check_job round trip.
export const GROK_CALL_BUDGET_MS = 40_000;

// /api/mcp-studio serves every other MCP host: Claude, Cursor, VS Code, Copilot
// Studio and Microsoft 365 Copilot, scripts. A call that asked for progress
// streams a frame per job stage (./handler.js streamToolCall), so it may wait
// the whole render. A plain JSON call sees nothing until the result, and the MCP
// TypeScript SDK every common host builds on drops a request at 60 s by default,
// so that call answers inside this budget with the model or a pending job.
export const STUDIO_UNSTREAMED_CALL_BUDGET_MS = 40_000;

// /api/mcp-grok also serves the account's agent tools (./account-tools.js) to a
// caller that signs in. Which sentence the model reads depends on whether this
// request carried a valid credential. Nothing here names coins, tokens, prices,
// trading or wallets: tests/mcp-grok-no-crypto.test.js holds both to that.
const GROK_SIGNED_IN_INSTRUCTIONS = [
	'This connector is signed in to a three.ws account, so making models works and it can also manage the account\'s',
	'agents: list_my_agents, attach_avatar_to_agent (give an agent a generated body), remember and recall (agent',
	'memory), the custom skill tools, list_my_avatars and get_embed_code.',
];
const GROK_ANONYMOUS_INSTRUCTIONS = [
	'This connector is not signed in to a three.ws account, so never tell the user their account is connected. The',
	'catalog, the docs, job status and Anatomy cutaways work now; to make models and manage the account\'s agents (their 3D bodies,',
	'memory and skills), the user signs in with a free account: the steps are at https://three.ws/api/mcp-grok?connect.',
];

const CATALOG_INSTRUCTIONS = [
	'Before generating a prop, character or animation, search_catalog(q) searches about 1,300 ready-made items three.ws',
	'already publishes (CC0 props, rigged characters under the Mixamo licence, and motion clips); get_item_source(id)',
	'returns paste-ready code for a match. While the person is not signed in, offer catalog matches. Say whether you used an existing asset or generated a new one. For how-to questions about three.ws itself,',
	'search_docs(query) returns the documentation sections that answer them.',
];

// The full and Grok surfaces list get_job (./job-tools.js); the ChatGPT one
// collects jobs through its inline viewer instead.
const JOB_INSTRUCTIONS = [
	'Every generation tool takes an optional idempotency_key: calling again with the same key within 24 hours returns',
	'the first call\'s job instead of generating twice, so set one whenever a call might be retried. get_job(job_id)',
	'reports status, progress and eta_seconds for a pending job, and the model links once it is done.',
];

const ANATOMY_INSTRUCTIONS = [
	'To show how a machine works (an engine, reactor, pump, watch, rocket), build an interactive 3D cutaway yourself:',
	'anatomy_spec_guide returns the spec reference, you write the whole machine as one JSON spec, and',
	'anatomy_publish(spec, prompt, model) returns a https://three.ws/anatomy/<id> link to share, where people rotate,',
	'explode, cut open and tour it. It needs no account. anatomy_search finds machines that already exist, and',
	'anatomy_get(id, include_spec) reads one to explain it or to edit and publish a new version.',
];

const PANO_INSTRUCTIONS = [
	'For 360 camera footage: pano_capture_start(source_url, source_kind) turns a 360 video, set of 360 photos or raw',
	'.insv/.insp files at a public https URL into a Gaussian splat scene (PLY, SPZ, preview video) and returns a job_id;',
	'pano_capture_status(job_id) collects it. pano_scene_create(image_url, source_kind) turns one 360 photo into a depth',
	'shell (GLB, PLY) collected with pano_scene_status. Files on disk go through `npx @three-ws/cli capture 360 <file>`.',
];

const WORKFLOW_INSTRUCTIONS = [
	'To run a whole saved pipeline in one call: list_workflows shows the Forge workflows saved to the signed-in account',
	'(built at https://three.ws/forge/workflows) with their input node ids; run_workflow(workflow_id, inputs) runs one',
	'headless and returns a run_id; workflow_run_status(run_id) moves it on and returns every output link when done.',
];

const PERSONA_INSTRUCTIONS = [
	'To give the assistant a LIVING body: create_agent_persona(glb_url, name) saves a rigged model as a named,',
	'persistent persona and returns a persona_id; persona_say(persona_id, text) makes that body lip-sync the reply and',
	'emote; get_agent_persona(persona_id) brings the same body back in a later session. The persona renders inline and',
	'idles between turns.',
];

// Three surfaces share this dispatcher, each advertising a consistent set of
// tools, widgets and model instructions.
//   full     /api/mcp-studio: every tool and both widgets, for Claude, the
//            examples, and any MCP host that renders the inline living body,
//            plus the free asset catalog tools (./catalog-tools.js), the only
//            place a keyless MCP client can reach them.
//   chatgpt  /api/mcp-chatgpt: the eight tools in ./tools.js and the
//            model-viewer widget only. The persona widget frames the hosted
//            embodiment page, which requires frameDomains, and OpenAI's app
//            guidelines reserve frame domains for embedding an essential
//            third-party experience, saying those apps "are often not approved
//            for broad distribution". Framing our own page is not that case, so
//            the plugin listing leaves the persona tools out rather than ask
//            review for an exception.
//   grok     /api/mcp-grok: every tool of the full surface for Grok Bot and the
//            xAI Responses API, with a per-call budget and instructions that
//            hand out links in place of the widgets Grok does not render, so
//            it lists no widget templates and no ui:// resources. A caller
//            that signs in (OAuth 2.1 or a connector key, ./handler.js) also
//            gets the account's agent tools (./account-tools.js), never a
//            value-moving one. ./handler.js keys its generation caps on the MCP
//            session, because every Grok user reaches us from xAI's shared
//            egress.
// The full and Grok surfaces also serve the guided prompts written for an
// unattended agent (api/_mcp/prompts.js, the `agent` ones), rendered against
// the same tool list the caller gets from tools/list, so a prompt is listed
// only when every tool it names is one this caller can call. The ChatGPT
// listing serves none.
// check_job, get_job and the persona tools stay out of the generation quota; see
// ./handler.js callsGenerationTool. look_at_model renders frames server-side, so
// it rides that quota.
// A tool descriptor without the Apps SDK keys that bind it to a widget
// template, for a surface whose host renders none.
function withoutWidgetMeta(catalog) {
	return catalog.map((tool) => {
		if (!tool._meta) return tool;
		const meta = Object.fromEntries(Object.entries(tool._meta).filter(([key]) => !key.startsWith('openai/')));
		const { _meta: _dropped, ...rest } = tool;
		return Object.keys(meta).length ? { ...rest, _meta: meta } : rest;
	});
}

// MCP 2025-06-18 _meta key format: an optional dotted prefix ending in one
// slash, then a name that starts and ends alphanumeric. The Apps SDK status
// keys (openai/toolInvocation/invoking and /invoked) put a second slash in the
// name, and strict clients such as Microsoft Agent Framework refuse to load a
// server that advertises them. ChatGPT reads them, so only /api/mcp-chatgpt
// keeps them; the full surface drops them and keeps every conformant key,
// openai/outputTemplate included, so other Apps SDK hosts still render widgets.
const MCP_META_KEY =
	/^(?:[A-Za-z](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\/)?[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?$/;

function withConformantMeta(catalog) {
	return catalog.map((tool) => {
		if (!tool._meta) return tool;
		const meta = Object.fromEntries(Object.entries(tool._meta).filter(([key]) => MCP_META_KEY.test(key)));
		const { _meta: _dropped, ...rest } = tool;
		return Object.keys(meta).length ? { ...rest, _meta: meta } : rest;
	});
}

// The tools that make, change or render a model, plus saving a persona: each
// needs a signed-in account. The value is the action named in the sign-in
// message ("Sign in to make a 3D model").
const CREATOR_ACTIONS = Object.freeze({
	forge_free: 'make a 3D model',
	mesh_forge: 'make a 3D model',
	text_to_avatar: 'make a 3D avatar',
	forge_avatar: 'make a 3D avatar',
	rig_mesh: 'rig a 3D model',
	refine_model: 'refine a 3D model',
	look_at_model: 'render views of a 3D model',
	critique_model: 'review a 3D model',
	create_agent_persona: 'save an agent persona',
	pano_capture_start: 'turn 360 footage into a 3D scene',
	pano_capture_status: 'read a 360 capture',
	pano_capture_list: 'list your 360 captures',
	pano_scene_create: 'turn a 360 photo into a 3D scene',
	pano_scene_status: 'read a 360 depth shell',
	list_workflows: 'list your saved workflows',
	run_workflow: 'run a saved workflow',
	workflow_run_status: 'read a workflow run',
});

export const CREATOR_TOOL_NAMES = new Set(Object.keys(CREATOR_ACTIONS));

// Creator tools that only read the account (render views of a model, the
// caller's own 360 jobs): they need a signed-in account but not avatars:write,
// so a read-only grant keeps them.
// critique_model reviews with a read grant; its handler asks for write itself
// when the call runs a fix (apply or fix), since that makes new models.
export const CREATOR_READS = new Set(['look_at_model', 'critique_model', 'pano_capture_status', 'pano_capture_list', 'pano_scene_status', 'list_workflows', 'workflow_run_status']);

// Declare up front (the Apps SDK `securitySchemes` field) which tools need an
// account, so a host can offer sign-in before the first call instead of after
// a refusal.
function withSecuritySchemes(catalog) {
	return catalog.map((tool) => ({
		...tool,
		securitySchemes: CREATOR_TOOL_NAMES.has(tool.name) ? CREATOR_SECURITY_SCHEMES : OPEN_SECURITY_SCHEMES,
	}));
}

// The ChatGPT app's tool set is what its directory listing was reviewed with,
// so a new studio tool joins it only through a new submission (an owner step).
// critique_model is served on the full and Grok surfaces until then.
const NOT_ON_CHATGPT = new Set(['critique_model']);

const SURFACES = {
	full: {
		server: 'mcp-studio',
		catalog: withSecuritySchemes(withConformantMeta([...TOOL_CATALOG, ...JOB_TOOL_CATALOG, ...CATALOG_TOOL_CATALOG, ...PANO_TOOL_CATALOG, ...PERSONA_TOOL_CATALOG, ...WORKFLOW_TOOL_CATALOG])),
		tools: { ...TOOLS, ...JOB_TOOLS, ...CATALOG_TOOLS, ...PANO_TOOLS, ...PERSONA_TOOLS, ...WORKFLOW_TOOLS },
		widgets: true,
		personas: true,
		prompts: true,
		jobTool: 'get_job',
		instructions: [...BASE_INSTRUCTIONS, ...JOB_INSTRUCTIONS, ...CATALOG_INSTRUCTIONS, ...ANATOMY_INSTRUCTIONS, ...PANO_INSTRUCTIONS, ...WORKFLOW_INSTRUCTIONS, ...PERSONA_INSTRUCTIONS].join(' '),
		unstreamedCallBudgetMs: STUDIO_UNSTREAMED_CALL_BUDGET_MS,
	},
	chatgpt: {
		server: 'mcp-chatgpt',
		catalog: withSecuritySchemes(TOOL_CATALOG.filter((t) => !NOT_ON_CHATGPT.has(t.name))),
		tools: Object.fromEntries(Object.entries(TOOLS).filter(([name]) => !NOT_ON_CHATGPT.has(name))),
		widgets: true,
		personas: false,
		instructions: [...BASE_INSTRUCTIONS, ...CHATGPT_INSTRUCTIONS].join(' '),
		callBudgetMs: CHATGPT_CALL_BUDGET_MS,
	},
	grok: {
		server: 'mcp-grok',
		catalog: withSecuritySchemes(withoutWidgetMeta([...TOOL_CATALOG, ...JOB_TOOL_CATALOG, ...CATALOG_TOOL_CATALOG, ...PANO_TOOL_CATALOG, ...PERSONA_TOOL_CATALOG, ...WORKFLOW_TOOL_CATALOG])),
		tools: { ...TOOLS, ...JOB_TOOLS, ...CATALOG_TOOLS, ...PANO_TOOLS, ...PERSONA_TOOLS, ...WORKFLOW_TOOLS },
		widgets: false,
		personas: true,
		accounts: true,
		prompts: true,
		jobTool: 'get_job',
		instructions: [
			...BASE_INSTRUCTIONS,
			...JOB_INSTRUCTIONS,
			...CATALOG_INSTRUCTIONS,
			...ANATOMY_INSTRUCTIONS,
			...PANO_INSTRUCTIONS,
			...WORKFLOW_INSTRUCTIONS,
			...PERSONA_INSTRUCTIONS,
			...GROK_INSTRUCTIONS,
		].join(' '),
		signedInInstructions: GROK_SIGNED_IN_INSTRUCTIONS.join(' '),
		anonymousInstructions: GROK_ANONYMOUS_INSTRUCTIONS.join(' '),
		callBudgetMs: GROK_CALL_BUDGET_MS,
	},
};

export const SURFACE_NAMES = Object.keys(SURFACES);

/** Does this surface serve the account's agent tools to a signed-in caller? */
export function surfaceServesAccounts(name) {
	return Boolean(Object.hasOwn(SURFACES, name) && SURFACES[name].accounts);
}

function surfaceOf(name) {
	return Object.hasOwn(SURFACES, name) ? SURFACES[name] : SURFACES.full;
}

/** The endpoint name a surface is served at (mcp-studio, mcp-chatgpt, mcp-grok). */
export function surfaceServer(name) {
	return surfaceOf(name).server;
}

/** The tool descriptors a surface advertises on tools/list. */
export function toolCatalogFor(name = 'full') {
	return surfaceOf(name).catalog;
}

/** The handler map ({ name: { handler, validate } }) behind a surface's tools. */
export function toolsFor(name = 'full') {
	return surfaceOf(name).tools;
}

// The Apps SDK widget resources: the model viewer every generation tool renders,
// and the living-body persona widget the embodiment tools render. _meta (incl.
// the CSP) is built per call so the storage origin always tracks env.
function widgetResources({ widgets = true, personas = true } = {}) {
	if (!widgets) return [];
	const all = [
		{
			uri: COMPONENT_URI,
			name: 'three.ws 3D model viewer',
			description: 'Interactive 3D viewer that renders a generated GLB model inline.',
			mimeType: COMPONENT_MIME,
			text: COMPONENT_HTML,
			_meta: {
				'openai/widgetDescription': 'Interactive 3D viewer for a generated model: rotate, view, and download the GLB.',
				'openai/widgetCSP': componentCsp(),
				'openai/widgetDomain': 'https://three.ws',
				'openai/widgetPrefersBorder': true,
			},
		},
		{
			uri: PERSONA_COMPONENT_URI,
			name: 'three.ws living agent',
			description: 'Live agent body that idles between turns, lip-syncs replies, and emotes.',
			mimeType: COMPONENT_MIME,
			text: PERSONA_COMPONENT_HTML,
			_meta: {
				'openai/widgetDescription': 'A live 3D agent body: it idles between turns, lip-syncs each reply, and shows emotion.',
				'openai/widgetCSP': personaComponentCsp(),
				'openai/widgetDomain': 'https://three.ws',
				'openai/widgetPrefersBorder': true,
			},
		},
	];
	return personas ? all : all.filter((r) => r.uri !== PERSONA_COMPONENT_URI);
}

/**
 * The resources/list payload a surface serves (no widget HTML bodies). The MCP
 * census (api/_lib/mcp-census.js) counts these so the published totals match
 * what each studio endpoint answers.
 */
export function resourcesForSurface(name = 'full') {
	return widgetResources(surfaceOf(name)).map(({ text: _t, ...r }) => r);
}

/** Does this surface serve the guided prompts (api/_mcp/prompts.js)? */
export function surfaceServesPrompts(name = 'full') {
	return Boolean(surfaceOf(name).prompts);
}

const log = logger('mcp-studio');

function ok(id, result) {
	return { jsonrpc: '2.0', id, result };
}

function rpcError(code, message, data) {
	const e = new Error(message);
	e.code = code;
	e.data = data;
	return e;
}

function summarize(args) {
	const o = {};
	for (const [k, v] of Object.entries(args || {})) {
		o[k] = typeof v === 'string' && v.length > 64 ? v.slice(0, 64) + '…' : v;
	}
	return o;
}

// `opts.caller` is who the studio's limits charge on this request, the
// `{ key, kind }` that ./handler.js studioCaller returns: an idempotency_key
// belongs to its key and usage_events labels the call by both; `opts.onProgress`
// receives status frames when the client asked for progress notifications;
// `opts.account` is the verified caller, which a creator tool requires.
//
// Every failed result leaves here with the shared failure facts (code,
// retryable, retry_after, help_url; see ./agent-failure.js), whichever gate,
// handler or catch produced it.
async function onToolCall(params, auth, started, req, surface, opts = {}) {
	return agentFailure(await runToolCall(params, auth, started, req, surface, opts), { base: originFromReq(req) });
}

async function runToolCall(params, auth, started, req, surface, opts = {}) {
	const { name, arguments: args = {} } = params || {};
	const tool = typeof name === 'string' && Object.hasOwn(surface.tools, name) ? surface.tools[name] : null;
	if (!tool) throw rpcError(-32602, `unknown tool: ${name}`);
	const creates = CREATOR_TOOL_NAMES.has(name);
	// Who made the call, for usage_events (./usage-tags.js): the account when
	// signed in, and a hashed label of the caller the limits charge.
	const who = { userId: opts.account?.userId ?? null, clientId: usageClientLabel(surface.server, opts.caller) };
	if (creates && !opts.account?.userId) {
		recordEvent({ ...who, kind: 'tool_call', tool: name, status: 'sign_in_required', latencyMs: Date.now() - started, meta: { server: surface.server } });
		return signInToolResult(req, { action: CREATOR_ACTIONS[name] });
	}
	if (creates && !CREATOR_READS.has(name) && writeScopeMissing(opts.account)) {
		recordEvent({ ...who, kind: 'tool_call', tool: name, status: 'insufficient_scope', latencyMs: Date.now() - started, meta: { server: surface.server } });
		return writeScopeToolResult(req, { action: CREATOR_ACTIONS[name] });
	}
	const sentArgs = { ...args };
	const gate = await gateCall(POLICY_SERVER, name, sentArgs, auth, req);
	if (!gate.ok) return gate.result;
	if (tool.validate && !tool.validate(args)) {
		const first = tool.validate.errors?.[0];
		const detail = first ? `${first.instancePath || '(root)'} ${first.message || 'invalid'}` : 'invalid arguments';
		throw rpcError(-32602, `invalid params for ${name}: ${detail}`);
	}
	try {
		const budgetMs = surface.callBudgetMs || (opts.onProgress ? 0 : surface.unstreamedCallBudgetMs || 0);
		const ctx = {
			...(budgetMs ? { deadline: started + budgetMs } : {}),
			jobTool: surface.jobTool || 'check_job',
			...(opts.caller?.key ? { caller: opts.caller.key } : {}),
			...(opts.onProgress ? { onProgress: opts.onProgress } : {}),
			...(creates ? { account: opts.account, creatorAuth: creatorForgeAuth(opts.account, req) } : {}),
		};
		const result = await tool.handler(args, auth, req, ctx);
		const glb = madeModelUrl(name, result, ctx.jobTool);
		recordEvent({
			...who,
			kind: 'tool_call',
			tool: name,
			latencyMs: Date.now() - started,
			meta: { args_summary: summarize(args), server: surface.server, ...(glb ? { glb } : {}) },
		});
		return await finishCall(POLICY_SERVER, name, sentArgs, auth, result, gate.preview);
	} catch (err) {
		recordEvent({ ...who, kind: 'tool_call', tool: name, status: 'error', latencyMs: Date.now() - started, meta: { error: err.message, server: surface.server } });
		if (err.code && typeof err.code === 'number') throw err;
		const { message } = sanitizeToolError(err, { tool: name, server: surface.server, log });
		return thrownFailure(message, { base: originFromReq(req), userMessage: Boolean(err?.userMessage), code: typeof err?.code === 'string' ? err.code : null });
	}
}

// What tools/list shows this caller: the surface's studio tools after the tool
// policy, plus the account tools when a signed-in caller reached a surface that
// serves accounts.
async function listedTools(surface, signedIn, account, auth, req) {
	const studio = await listForRequest(POLICY_SERVER, surface.catalog, auth, req);
	if (!signedIn) return studio;
	return [...studio, ...(await accountToolCatalog(account, req))];
}

// `opts.account` is the signed-in principal on a surface that serves accounts
// (./handler.js), or null. Studio tools run as the per-IP `auth` for the
// limits; the creator tools also need the account, which they forward to the
// forge so the model belongs to it. The account tools appear only on a surface
// that serves accounts.
export async function dispatch(
	msg,
	auth,
	req,
	{ surface: surfaceName = 'full', caller = null, onProgress = null, account = null } = {},
) {
	const surface = surfaceOf(surfaceName);
	const signedIn = Boolean(surface.accounts && account?.userId);
	const started = Date.now();
	const id = msg.id;
	const isNotification = id === undefined;
	try {
		if (msg.jsonrpc != null && msg.jsonrpc !== '2.0') throw rpcError(-32600, 'invalid Request');
		const method = msg.method;

		if (method === 'initialize') {
			const accountNote = surface.accounts ? [signedIn ? surface.signedInInstructions : surface.anonymousInstructions] : [];
			return ok(id, {
				protocolVersion: PROTOCOL_VERSION,
				serverInfo: SERVER_INFO,
				capabilities: {
					tools: { listChanged: false },
					...(surface.widgets ? { resources: { listChanged: false, subscribe: false } } : {}),
					...(surface.prompts ? { prompts: PROMPT_CAPABILITIES } : {}),
					logging: {},
				},
				instructions: [surface.instructions, ...accountNote].join(' '),
			});
		}
		if (method === 'ping') return ok(id, {});
		if (method === 'notifications/initialized') return null;
		if (method === 'tools/list') return ok(id, { tools: await listedTools(surface, signedIn, account, auth, req) });
		if (method === 'tools/call') {
			const name = msg.params?.name;
			if (surface.accounts && !Object.hasOwn(surface.tools, name) && isAccountTool(name)) {
				if (!signedIn) {
					throw rpcError(-32002, `${name} manages a three.ws account and needs a signed-in connector`, {
						reason: 'sign_in_required',
						tool: name,
						oauth_url: `${studioOrigin()}/api/mcp-grok?auth=oauth`,
						sign_in_url: `${studioOrigin()}/api/mcp-grok?connect`,
						docs: `${studioOrigin()}/docs/grok`,
					});
				}
				const response = await callAccountTool(msg, account, req);
				if (response) return response;
				throw rpcError(-32002, `${name} is not available to this connector: its scopes or your MCP tool settings leave it off`, {
					reason: 'tool_not_granted',
					tool: name,
					settings: `${studioOrigin()}/settings/mcp-tools`,
					docs: `${studioOrigin()}/docs/mcp#api-key-scopes`,
				});
			}
			return ok(id, await onToolCall(msg.params, auth, started, req, surface, { caller, onProgress, account }));
		}
		if (method === 'resources/list') {
			return ok(id, { resources: widgetResources(surface).map(({ text: _t, ...r }) => r) });
		}
		if (method === 'resources/read') {
			const uri = msg.params?.uri;
			const res = widgetResources(surface).find((r) => r.uri === uri);
			if (!res) throw rpcError(-32602, `unknown resource: ${uri}`);
			return ok(id, { contents: [{ uri: res.uri, mimeType: res.mimeType, text: res.text, _meta: res._meta }] });
		}
		if (method === 'resources/templates/list') return ok(id, { resourceTemplates: [] });
		if (surface.prompts && (method === 'prompts/list' || method === 'prompts/get')) {
			const catalog = await listedTools(surface, signedIn, account, auth, req);
			return ok(id, handlePromptMethod(surface.server, catalog, method, msg.params));
		}
		if (method === 'prompts/list') return ok(id, { prompts: [] });
		if (method === 'logging/setLevel') return ok(id, {});

		throw rpcError(-32601, `method not found: ${method}`);
	} catch (err) {
		log.warn('rpc_error', { method: msg.method, code: err.code, message: err.message });
		if (isNotification) return null;
		return { jsonrpc: '2.0', id, error: { code: err.code || -32603, message: err.message || 'internal error', data: err.data } };
	}
}
