// The hosted 3D tool sets that live outside the seven legacy endpoints, as
// sources of the unified registry (api/_mcpall/sources.js), so /mcp and the 3D
// suite at /mcp/3d (api/_mcpall/views.js) serve them with the same sign-in,
// policy tiers and rate limits as every other tool.
//
//   motion       motion.three.ws/mcp, video to 3D animation (proxied)
//   3d-toolkit   3d-toolkit.three.ws/mcp, model inspection, validation,
//                rendering, optimization and conversion (proxied)
//   scene        @three-ws/scene-mcp, one sentence to a 3D diorama
//   portal       @three-ws/portal, a website as a walkable 3D world
//   ar-studio    3d-ar-studio, models in a person's room through AR links
//   teams        3D Studio for teams (/api/mcp-studio/teams)
//   3d-suite     read_resource over the 3D asset resource only
//
// Nothing is copied. A proxied source lists the committed snapshot of its
// upstream catalog (./remote-catalogs/<id>.json, refreshed and checked by
// `npm run sync:remote-mcp`) and forwards each call (./remote-mcp.js: deadline,
// circuit breaker, session handling), so tools/list never waits on another
// origin. A package source imports the package's own tool definitions and
// handlers and swaps only the transport (./local-api.js), so the tool runs the
// code its npm release runs. The teams source calls that server's own
// dispatcher, with its workspace allowance and content policy.
//
// Naming. A set keeps its tools' own names when none of them collides with a
// tool anywhere else in the registry (scene, portal). A set with a collision
// gets a prefix on every tool, so its tools still read as one set:
// motion -> mocap_, 3d-toolkit -> toolkit_, ar-studio -> ar_, teams -> teams_
// (`toolkit_inspect_model`, never a second `inspect_model`). The prefixed name
// is the name the source publishes; the upstream name only appears on the
// wire to the upstream, and every upstream name in a description or a result
// is rewritten to the prefixed one, so an agent is never pointed at a name
// this server does not serve.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { z } from 'zod';

import { toolDefs as SUITE_RESOURCE_DEFS } from '../_mcp3d/tools/resources.js';
import { readResourceToolResult } from '../_mcp/resources.js';
import { clientIp } from '../_lib/rate-limit.js';
import { TEAMS_CATALOG } from '../_mcp-studio/teams/tools.js';
import { callTeamsTool } from '../_mcp-studio/teams/dispatch.js';
import { TOOLS as SCENE_TOOLS } from '../../packages/scene-mcp/src/tools/index.js';
import { runTool as runSceneTool } from '../../packages/scene-mcp/src/lib/run-tool.js';
import { withHostedTransport as withSceneTransport } from '../../packages/scene-mcp/src/lib/api.js';
import { PORTAL_TOOLS } from '../../packages/portal/src/tools.js';
import { createTools as createArTools, readEnv as readArEnv } from '../../packages/ar-studio/mcp/tools.js';
import { createForgeClient as createArForgeClient } from '../../packages/ar-studio/src/forge/client.js';
import { createRemoteMcp } from './remote-mcp.js';
import { localApiFetch, localViewFetch } from './local-api.js';
import { THREE_D_VIEW } from './views.js';
import { SUITE_MODEL_TOOLS } from './suite-models.js';

function rpcError(code, message, data) {
	return Object.assign(new Error(message), { code, data });
}

/** `<prefix>_<name>`, or the name itself when it already leads with the prefix. */
export function prefixed(prefix, name) {
	if (!prefix) return name;
	return name === prefix || name.startsWith(`${prefix}_`) ? name : `${prefix}_${name}`;
}

/**
 * A function that rewrites whole-word tool names in a string, and a deep
 * version for a tool result (text blocks and every string in
 * structuredContent; object keys are left alone).
 * @param {Map<string,string>} map from -> to
 */
export function makeNameRewriter(map) {
	const names = [...map.keys()].filter((n) => n.includes('_') && map.get(n) !== n).sort((a, b) => b.length - a.length);
	const re = names.length ? new RegExp(`(?<![A-Za-z0-9_])(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z0-9_])`, 'g') : null;
	const text = (s) => (re && typeof s === 'string' ? s.replace(re, (m) => map.get(m) || m) : s);
	const deep = (v) => {
		if (typeof v === 'string') return text(v);
		if (Array.isArray(v)) return v.map(deep);
		if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)]));
		return v;
	};
	const result = (r) => {
		if (!re || !r || typeof r !== 'object') return r;
		return {
			...r,
			...(Array.isArray(r.content) ? { content: r.content.map((b) => (b && b.type === 'text' ? { ...b, text: text(b.text) } : b)) } : {}),
			...(r.structuredContent !== undefined ? { structuredContent: deep(r.structuredContent) } : {}),
		};
	};
	return { text, result };
}

/** A zod raw shape (what the MCP SDK's registerTool takes) as a JSON Schema object. */
export function zodShapeToJsonSchema(shape) {
	const { $schema: _s, ...schema } = z.toJSONSchema(z.object(shape), { target: 'draft-7', io: 'input' });
	return { ...schema, type: 'object' };
}

/** Validate against a zod raw shape the way the MCP SDK does: parsed args (defaults applied), or -32602. */
function zodArgs(shape, name, args) {
	const parsed = z.object(shape).safeParse(args && typeof args === 'object' && !Array.isArray(args) ? args : {});
	if (parsed.success) return parsed.data;
	const first = parsed.error.issues[0];
	throw rpcError(-32602, `invalid params for ${name}: ${first?.path?.length ? first.path.join('.') : '(root)'} ${first?.message || 'invalid'}`);
}

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

/** The fields of a tool descriptor every client reads; anything else an upstream adds stays behind. */
function pickDef(d) {
	return {
		name: d.name,
		...(d.title ? { title: d.title } : {}),
		description: d.description || '',
		inputSchema: d.inputSchema && typeof d.inputSchema === 'object' ? d.inputSchema : { type: 'object', properties: {} },
		...(d.annotations ? { annotations: { ...d.annotations } } : {}),
	};
}

// ── Proxied servers ──────────────────────────────────────────────────────────

const envNum = (name, fallback) => {
	const n = Number(process.env[name]);
	return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** The hosted MCP servers on other three.ws origins, and how they are proxied. */
export const REMOTE_MCP = Object.freeze([
	Object.freeze({
		id: 'motion',
		title: 'Video to Motion',
		label: 'The motion service (motion.three.ws)',
		defaultUrl: 'https://motion.three.ws/mcp',
		urlEnv: 'MOTION_MCP_URL',
		keyEnv: 'MOTION_MCP_API_KEY',
		timeoutEnv: 'MOTION_MCP_TIMEOUT_MS',
		// get_motion_job holds a call open up to 25 s while a job runs.
		timeoutMs: 45_000,
		prefix: 'mocap',
		policyServer: 'threews-motion',
	}),
	Object.freeze({
		id: '3d-toolkit',
		title: '3D Toolkit',
		label: 'The 3D toolkit service (3d-toolkit.three.ws)',
		defaultUrl: 'https://3d-toolkit.three.ws/mcp',
		urlEnv: 'TOOLKIT_MCP_URL',
		keyEnv: 'TOOLKIT_MCP_API_KEY',
		timeoutEnv: 'TOOLKIT_MCP_TIMEOUT_MS',
		// A large model renders in tens of seconds on the toolkit's CPU renderer.
		timeoutMs: 90_000,
		prefix: 'toolkit',
		policyServer: 'threews-3d-toolkit',
	}),
]);

// Literal paths, so a bundler's file tracer ships both catalogs with the function.
const CATALOG_FILES = Object.freeze({
	motion: new URL('./remote-catalogs/motion.json', import.meta.url),
	'3d-toolkit': new URL('./remote-catalogs/3d-toolkit.json', import.meta.url),
});

/** The committed snapshot of a proxied server's catalog. */
export function remoteCatalog(id) {
	if (!Object.hasOwn(CATALOG_FILES, id)) throw new Error(`no committed catalog for remote MCP server "${id}"`);
	return JSON.parse(readFileSync(CATALOG_FILES[id], 'utf8'));
}

const remoteClients = new Map();

/** The shared client for one proxied server (one session and one breaker per process). */
export function remoteClient(remote) {
	if (!remoteClients.has(remote.id)) {
		remoteClients.set(
			remote.id,
			createRemoteMcp({
				label: remote.label,
				url: () => process.env[remote.urlEnv] || remote.defaultUrl,
				apiKey: () => process.env[remote.keyEnv] || '',
				timeoutMs: envNum(remote.timeoutEnv, remote.timeoutMs),
			}),
		);
	}
	return remoteClients.get(remote.id);
}

/** Test hook: forget every remote client (sessions and breakers). */
export function resetRemoteClients() {
	remoteClients.clear();
}

// The motion server ties a job to the client that created it (its session or
// API key). Every three.ws account reaches it as that one client, so the proxy
// keeps accounts apart itself: an idempotency key is scoped to the account
// that sent it, and a job is cancelled or deleted only with the delete_token
// its creation returned to that account.
const MOTION_TOKEN_TOOLS = new Set(['cancel_motion_job', 'delete_motion']);
const MOTION_IDEMPOTENT_TOOLS = new Set(['create_motion_from_video', 'retarget_motion', 'make_loop']);
// Reads that start no work answer without an account; everything that queues
// a job, takes an upload or changes one needs one.
const MOTION_PUBLIC = new Set(['get_motion_job', 'list_rigs', 'list_sample_motions']);

function scopedIdempotencyKey(userId, key) {
	return `acct-${createHash('sha256').update(`${userId}\u0000${key}`).digest('hex').slice(0, 40)}`;
}

const REMOTE_ADAPT = {
	motion: {
		isPublic: (upstream) => MOTION_PUBLIC.has(upstream),
		def(d, rename) {
			if (!MOTION_TOKEN_TOOLS.has(d.name)) return d;
			const schema = d.inputSchema;
			return {
				...d,
				description: `${d.description} On three.ws, pass the delete_token that ${rename('create_motion_from_video')}, ${rename('make_loop')} or ${rename('retarget_motion')} returned.`,
				inputSchema: { ...schema, required: [...new Set([...(schema.required || []), 'delete_token'])] },
			};
		},
		args(upstream, args, auth, rename) {
			const out = { ...args };
			if (MOTION_TOKEN_TOOLS.has(upstream) && !(typeof out.delete_token === 'string' && out.delete_token.trim())) {
				throw rpcError(
					-32602,
					`${rename(upstream)} needs the delete_token that ${rename('create_motion_from_video')}, ${rename('make_loop')} or ${rename('retarget_motion')} returned for that job.`,
				);
			}
			if (MOTION_IDEMPOTENT_TOOLS.has(upstream) && typeof out.idempotency_key === 'string' && out.idempotency_key) {
				out.idempotency_key = scopedIdempotencyKey(auth?.userId || auth?.payer || 'anonymous', out.idempotency_key);
			}
			return out;
		},
	},
	'3d-toolkit': {
		// Each call fetches a model and spends CPU on it, so every one needs an account.
		isPublic: () => false,
	},
};

function remoteSource(remote) {
	const adapt = REMOTE_ADAPT[remote.id] || {};
	const catalog = remoteCatalog(remote.id);
	const toPublished = new Map(catalog.tools.map((t) => [t.name, prefixed(remote.prefix, t.name)]));
	const fromPublished = new Map([...toPublished].map(([u, p]) => [p, u]));
	const rewrite = makeNameRewriter(toPublished);
	const rename = (n) => toPublished.get(n) || n;
	const tools = catalog.tools.map((raw) => {
		let d = pickDef(raw);
		d = { ...d, description: rewrite.text(d.description) };
		if (adapt.def) d = adapt.def(d, rename);
		return { ...d, name: rename(raw.name) };
	});
	const validators = new Map(tools.map((d) => [d.name, ajv.compile(d.inputSchema)]));
	return {
		id: remote.id,
		policyServer: remote.policyServer,
		title: remote.title,
		endpoint: catalog.endpoint || remote.defaultUrl,
		remote: true,
		tools: () =>
			tools.map((def) => {
				const upstream = fromPublished.get(def.name);
				const validate = validators.get(def.name);
				return {
					def,
					scope: null,
					impl: null,
					async run(args, auth) {
						const sent = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
						if (!validate(sent)) {
							const first = validate.errors?.[0];
							throw rpcError(-32602, `invalid params for ${def.name}: ${first?.instancePath || '(root)'} ${first?.message || 'invalid'}`);
						}
						const forwarded = adapt.args ? adapt.args(upstream, sent, auth, rename) : sent;
						return rewrite.result(await remoteClient(remote).callTool(upstream, forwarded));
					},
				};
			}),
		isPublic: (name) => Boolean(adapt.isPublic?.(fromPublished.get(name) || name)),
		requiresPrincipal: (name) => !adapt.isPublic?.(fromPublished.get(name) || name),
		x402Amount: () => null,
	};
}

// ── Package sources ──────────────────────────────────────────────────────────

// A stdio package tells its user to set THREE_WS_API_KEY; here the account is
// the signed-in caller, so that instruction is dropped from what is listed.
export function hostedText(text) {
	return typeof text === 'string' ? text.replace(/\s*\((?:set )?THREE_WS_API_KEY\)/g, '') : text;
}

/** The account a package tool acts for: the signed-in caller, or nobody. */
function accountOf(auth) {
	return auth?.userId ? { userId: auth.userId, scope: auth.scope || '', source: auth.source || null } : null;
}

// @three-ws/scene-mcp: its reads (get_scene, list_scenes) are keyless on its
// own server and here; composing, building and exporting a world need an
// account. Same names as the stdio package, so the same policy rows
// (packages/mcp-policy/src/table.js 'scene-mcp').
const SCENE_PUBLIC = new Set(['get_scene', 'list_scenes']);

function sceneSource() {
	return {
		id: 'scene',
		policyServer: 'scene-mcp',
		title: 'Scenes',
		endpoint: '/mcp/3d',
		tools: () =>
			SCENE_TOOLS.map((tool) => ({
				def: pickDef({ ...tool, description: hostedText(tool.description), inputSchema: zodShapeToJsonSchema(tool.inputSchema) }),
				scope: null,
				impl: tool.handler,
				async run(args, auth, req) {
					const parsed = zodArgs(tool.inputSchema, tool.name, args);
					const account = accountOf(auth);
					return withSceneTransport({ fetch: localApiFetch({ req, account }), signedIn: Boolean(account) }, () => runSceneTool(tool, parsed));
				},
			})),
		isPublic: (name) => SCENE_PUBLIC.has(name),
		requiresPrincipal: (name) => !SCENE_PUBLIC.has(name),
		x402Amount: () => null,
	};
}

// @three-ws/portal: both tools read public pages through /api/portal, which
// rate-limits a fresh build per client address. No account needed.
function portalSource() {
	return {
		id: 'portal',
		policyServer: 'threews-portal',
		title: 'Portal',
		endpoint: '/mcp/3d',
		tools: () =>
			PORTAL_TOOLS.map((tool) => ({
				def: pickDef({ ...tool, inputSchema: zodShapeToJsonSchema(tool.inputSchema) }),
				scope: null,
				impl: tool.run,
				async run(args, auth, req) {
					const parsed = zodArgs(tool.inputSchema, tool.name, args);
					return tool.run(parsed, { fetch: localApiFetch({ req, account: accountOf(auth) }) });
				},
			})),
		isPublic: () => true,
		x402Amount: () => null,
	};
}

// 3d-ar-studio. Its generator speaks MCP to the free studio; here it speaks to
// the 3D suite itself (localViewFetch), so a model it makes is the suite's own
// forge_free run, under the caller's account, quota and policy. The rest is
// keyless link and page building. search_models can read a catalogue from any
// URL on the caller's machine; this server reads only the default one, so the
// `catalogue` argument is not offered.
const AR_ACCOUNT_TOOLS = new Set(['generate_3d_model', 'check_generation']);
const AR_HOSTED_DROP = Object.freeze({ search_models: ['catalogue'] });
// Long enough for the studio's own inline wait and a poll; a job still running
// after it comes back pending, for check_generation.
const AR_GENERATE_WAIT_MS = 20_000;

function arSource() {
	const env = readArEnv({});
	const listing = createArTools({ env });
	const toPublished = new Map(listing.map((t) => [t.name, prefixed('ar', t.name)]));
	const fromPublished = new Map([...toPublished].map(([u, p]) => [p, u]));
	const rewrite = makeNameRewriter(toPublished);
	const shapes = new Map(
		listing.map((t) => {
			const drop = new Set(AR_HOSTED_DROP[t.name] || []);
			return [t.name, Object.fromEntries(Object.entries(t.schema).filter(([k]) => !drop.has(k)))];
		}),
	);
	return {
		id: 'ar-studio',
		policyServer: 'threews-ar-studio',
		title: 'AR Studio',
		endpoint: '/mcp/3d',
		tools: () =>
			listing.map((t) => {
				const name = toPublished.get(t.name);
				const shape = shapes.get(t.name);
				return {
					def: pickDef({ ...t, name, description: hostedText(rewrite.text(t.description)), inputSchema: zodShapeToJsonSchema(shape) }),
					scope: null,
					impl: t.run,
					async run(args, auth, req) {
						const parsed = zodArgs(shape, name, args);
						const forge = createArForgeClient({
							endpoint: THREE_D_VIEW.endpoint,
							fetchImpl: localViewFetch({ view: THREE_D_VIEW, auth, req }),
							timeoutMs: AR_GENERATE_WAIT_MS,
						});
						const tool = createArTools({ env, forge }).find((x) => x.name === t.name);
						try {
							return rewrite.result(await tool.run(parsed));
						} catch (err) {
							const message = err?.message || 'That did not work.';
							return { content: [{ type: 'text', text: message }], structuredContent: { error: true, message }, isError: true };
						}
					},
				};
			}),
		isPublic: (name) => !AR_ACCOUNT_TOOLS.has(fromPublished.get(name) || name),
		requiresPrincipal: (name) => AR_ACCOUNT_TOOLS.has(fromPublished.get(name) || name),
		x402Amount: () => null,
	};
}

// 3D Studio for teams. Every tool works on a workspace's models, so every one
// needs an account; the teams dispatcher answers an anonymous call with its own
// sign-in steps all the same.
function teamsSource() {
	const toPublished = new Map(TEAMS_CATALOG.map((d) => [d.name, prefixed('teams', d.name)]));
	const fromPublished = new Map([...toPublished].map(([u, p]) => [p, u]));
	const rewrite = makeNameRewriter(toPublished);
	return {
		id: 'teams',
		policyServer: 'threews-3d-studio-teams',
		title: '3D Studio for teams',
		endpoint: '/api/mcp-studio/teams',
		tools: () =>
			TEAMS_CATALOG.map((raw) => {
				const name = toPublished.get(raw.name);
				return {
					def: pickDef({ ...raw, name, description: rewrite.text(raw.description) }),
					scope: null,
					impl: null,
					async run(args, auth, req) {
						const upstream = fromPublished.get(name);
						const result = await callTeamsTool({ name: upstream, arguments: args || {} }, req, { account: accountOf(auth), ip: clientIp(req) });
						return rewrite.result(result);
					},
				};
			}),
		isPublic: () => false,
		requiresPrincipal: () => true,
		x402Amount: () => null,
	};
}

// read_resource for the 3D suite: the 3D asset resource only (three://assets/<id>,
// what save_avatar and the avatar tools link to). The unified server's own
// read_resource also reads account, agent, wallet and payment resources, which
// a 3D editor plugin does not carry. The same source serves the account's own
// models and the in-chat viewer (./suite-models.js).
function suiteResourceSource() {
	const base = SUITE_RESOURCE_DEFS.find((d) => d.name === 'read_resource');
	const { handler: _h, ...pub } = base;
	const def = {
		...pub,
		description:
			'Read a three.ws 3D asset by URI: three://assets/<id> gives its name, visibility, size, GLB download URL and thumbnail. Public and unlisted assets are readable by anyone; private ones only by their owner. Omit uri to list what you can read. Set format to markdown for a readable rendering. Use this to follow a three://assets link another tool returned.',
		inputSchema: {
			...pub.inputSchema,
			properties: {
				...pub.inputSchema.properties,
				uri: { type: 'string', maxLength: 300, description: 'A three://assets/<id> URI. Omit to list what you can read here.' },
			},
		},
	};
	const validate = ajv.compile(def.inputSchema);
	const accountTools = new Set(SUITE_MODEL_TOOLS.filter((t) => t.account).map((t) => t.def.name));
	const modelTools = SUITE_MODEL_TOOLS.map((t) => {
		const check = ajv.compile(t.def.inputSchema);
		return {
			def: t.def,
			scope: null,
			impl: null,
			async run(args, auth, req) {
				const sent = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
				if (!check(sent)) throw rpcError(-32602, `invalid params for ${t.def.name}: ${check.errors?.[0]?.instancePath || '(root)'} ${check.errors?.[0]?.message || 'invalid'}`);
				return t.run(sent, auth, req);
			},
		};
	});
	return {
		id: '3d-suite',
		policyServer: 'threews-3d-suite',
		title: '3D suite',
		endpoint: '/mcp/3d',
		tools: () => [
			{
				def,
				scope: null,
				impl: null,
				async run(args, auth, req) {
					const sent = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
					if (!validate(sent)) throw rpcError(-32602, `invalid params for read_resource: ${validate.errors?.[0]?.instancePath || '(root)'} ${validate.errors?.[0]?.message || 'invalid'}`);
					return readResourceToolResult('mcp-3d-suite', sent, auth, req);
				},
			},
			...modelTools,
		],
		isPublic: (name) => !accountTools.has(name),
		requiresPrincipal: (name) => accountTools.has(name),
		x402Amount: () => null,
	};
}

export const THREE_D_SOURCES = [...REMOTE_MCP.map(remoteSource), sceneSource(), portalSource(), arSource(), teamsSource(), suiteResourceSource()];
