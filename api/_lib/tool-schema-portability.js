// Tool-schema portability: the rules a model provider enforces on the tool
// definitions an MCP client forwards to it, checked before a tool ships.
//
// One tool a provider cannot read takes every tool on the server offline for
// that provider: on 2026-11-21 pano_capture_start shipped a root `anyOf` and
// xAI answered every Grok request that carried the three.ws connector with
// HTTP 400 invalid_client_tool_schema for six days. This module is the shared
// gate: tests/tool-schema-portability.test.js runs it over every published
// server's catalog, and api/_lib/mcp-probe.js runs the xAI rules on each live
// tools/list.
//
// Only rules a provider documents are encoded, each with its source (fetched
// 2026-12-08):
//
//   mcp     MCP schema 2025-11-25, Tool.inputSchema: `type: "object"`,
//           "Currently restricted to type: "object" at the root level."
//           https://modelcontextprotocol.io/specification/2025-11-25/schema#tool-inputschema
//   xai     Function calling, "Parameter schema": the root must be an object,
//           or an anyOf/oneOf whose every branch is an object; anything else
//           "is rejected with a 400 error that names the tool"; at most 1,000
//           tools per request.
//           https://docs.x.ai/developers/tools/function-calling#parameter-schema
//           Structured outputs, "Rejected schemas" (tool schemas "follow the
//           same JSON Schema support rules"): empty enum/anyOf/oneOf/allOf, a
//           property schema of `false`, `items` as an array, a pattern that is
//           not a valid regex or uses backreferences, Unicode property escapes
//           or word boundaries, and a nullable or non-object root all answer 400.
//           https://docs.x.ai/developers/model-capabilities/text/structured-outputs#rejected-schemas
//   openai  Structured outputs, "Root objects must not be anyOf and must be an
//           object". https://developers.openai.com/api/docs/guides/structured-outputs#root-objects-must-not-be-anyof-and-must-be-an-object
//           The other strict-mode requirements (every property required,
//           additionalProperties false everywhere, no allOf/not/if) are not
//           encoded: a function sent without `strict` falls back to best-effort
//           calling instead of failing ("Responses requests will attempt to
//           normalize your schema into strict mode when possible, and will fall
//           back to non-strict"), and MCP tools with optional inputs could
//           never meet them. https://developers.openai.com/api/docs/guides/function-calling#strict-mode
//   gemini  FunctionDeclaration: name "Must be a-z, A-Z, 0-9, or contain
//           underscores, colons, dots, and dashes, with a maximum length of
//           128"; parametersJsonSchema "must describe an object".
//           https://ai.google.dev/api/caching#FunctionDeclaration
//           The legacy `parameters` field takes an OpenAPI 3.0 Schema subset
//           (no oneOf, allOf, const, $ref or additionalProperties); clients
//           that forward an MCP inputSchema send it as parametersJsonSchema, so
//           that subset is not a rule here.
//   anthropic  Messages API, Tool: input_schema `type: "object"`; name
//           `^[a-zA-Z0-9_-]{1,128}$`.
//           https://platform.claude.com/docs/en/api/messages/create
//           The structured-outputs schema limits apply to `strict: true` tools
//           only, which MCP clients do not set, so they are not encoded.
//
// Every client also gets the MCP rule: a server that breaks it is broken for
// every client, whatever the provider behind it accepts.

export const CLIENTS = Object.freeze(['xai', 'openai', 'gemini', 'anthropic']);

const MCP_SCHEMA_URL = 'https://modelcontextprotocol.io/specification/2025-11-25/schema#tool-inputschema';
const XAI_FC_URL = 'https://docs.x.ai/developers/tools/function-calling#parameter-schema';
const XAI_SO_URL = 'https://docs.x.ai/developers/model-capabilities/text/structured-outputs#rejected-schemas';
const OPENAI_URL = 'https://developers.openai.com/api/docs/guides/structured-outputs#root-objects-must-not-be-anyof-and-must-be-an-object';
const GEMINI_URL = 'https://ai.google.dev/api/caching#FunctionDeclaration';
const ANTHROPIC_URL = 'https://platform.claude.com/docs/en/api/messages/create';

/** Every rule this module enforces, with the clients it applies to and its source. */
export const PORTABILITY_RULES = Object.freeze({
	'mcp-root-object': { clients: CLIENTS, url: MCP_SCHEMA_URL, summary: 'inputSchema is a JSON object whose root has type "object".' },
	'xai-root-object': { clients: ['xai'], url: XAI_FC_URL, summary: 'The root is type "object" (not nullable), and a root anyOf/oneOf has only type "object" branches.' },
	'xai-empty-combinator': { clients: ['xai'], url: XAI_SO_URL, summary: 'No enum, anyOf, oneOf or allOf with zero entries, at any depth.' },
	'xai-false-property': { clients: ['xai'], url: XAI_SO_URL, summary: 'No property whose schema is the literal false.' },
	'xai-items-array': { clients: ['xai'], url: XAI_SO_URL, summary: '`items` is a schema, never an array (use prefixItems for tuples).' },
	'xai-pattern': { clients: ['xai'], url: XAI_SO_URL, summary: 'Every pattern is a valid regex with no backreference, Unicode property escape or word boundary.' },
	'xai-tool-count': { clients: ['xai'], url: XAI_FC_URL, summary: 'At most 1,000 tools in one request.' },
	'openai-root-object': { clients: ['openai'], url: OPENAI_URL, summary: 'The root is type "object" and carries no anyOf.' },
	'gemini-root-object': { clients: ['gemini'], url: GEMINI_URL, summary: 'parametersJsonSchema describes an object.' },
	'gemini-name': { clients: ['gemini'], url: GEMINI_URL, summary: 'Tool name is 1 to 128 of a-z, A-Z, 0-9, underscore, colon, dot or dash.' },
	'anthropic-root-object': { clients: ['anthropic'], url: ANTHROPIC_URL, summary: 'input_schema has type "object".' },
	'anthropic-name': { clients: ['anthropic'], url: ANTHROPIC_URL, summary: 'Tool name matches ^[a-zA-Z0-9_-]{1,128}$.' },
});

const XAI_MAX_TOOLS = 1000;
const GEMINI_NAME_RE = /^[a-zA-Z0-9_:.-]{1,128}$/;
const ANTHROPIC_NAME_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isObjectTyped = (s) => isObj(s) && s.type === 'object';

function violation(rule, path, message) {
	return { path, rule, message, url: PORTABILITY_RULES[rule].url };
}

function assertClient(client) {
	if (!CLIENTS.includes(client)) throw new TypeError(`unknown client "${client}"; expected one of ${CLIENTS.join(', ')}`);
}

// Keywords whose value is one subschema, a map of subschemas, or a list of them.
const ONE_SCHEMA = ['additionalProperties', 'unevaluatedProperties', 'propertyNames', 'not', 'if', 'then', 'else', 'contains', 'unevaluatedItems'];
const SCHEMA_MAPS = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'];
const SCHEMA_LISTS = ['anyOf', 'oneOf', 'allOf', 'prefixItems'];

/** Visit every subschema with its JSON Pointer path, the root included. */
function walk(schema, visit, path = '') {
	if (!isObj(schema)) return;
	visit(schema, path);
	for (const k of ONE_SCHEMA) if (isObj(schema[k])) walk(schema[k], visit, `${path}/${k}`);
	if (isObj(schema.items)) walk(schema.items, visit, `${path}/items`);
	if (Array.isArray(schema.items)) schema.items.forEach((s, i) => walk(s, visit, `${path}/items/${i}`));
	for (const k of SCHEMA_MAPS) {
		if (!isObj(schema[k])) continue;
		for (const [name, sub] of Object.entries(schema[k])) walk(sub, visit, `${path}/${k}/${escapePointer(name)}`);
	}
	for (const k of SCHEMA_LISTS) {
		if (Array.isArray(schema[k])) schema[k].forEach((s, i) => walk(s, visit, `${path}/${k}/${i}`));
	}
}

function escapePointer(s) {
	return String(s).replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * Why xAI refuses a `pattern`, or null when it accepts it. xAI rejects a
 * pattern that is not a valid regex or that uses a backreference (\1, \k<n>),
 * a Unicode property escape (\p{..}, \P{..}) or a word boundary (\b, \B).
 * Inside a character class \b is a backspace and \1 an escape, not those.
 */
export function xaiPatternProblem(pattern) {
	if (typeof pattern !== 'string') return 'pattern is not a string';
	try {
		new RegExp(pattern);
	} catch (err) {
		return `not a valid regular expression (${err.message})`;
	}
	let inClass = false;
	for (let i = 0; i < pattern.length; i++) {
		const c = pattern[i];
		if (c === '\\') {
			const n = pattern[i + 1];
			if (n === 'p' || n === 'P') return `uses a Unicode property escape (\\${n})`;
			if (!inClass && (n === 'b' || n === 'B')) return `uses a word boundary (\\${n})`;
			if (!inClass && n === 'k' && pattern[i + 2] === '<') return 'uses a named backreference (\\k<...>)';
			if (!inClass && n >= '1' && n <= '9') return `uses a backreference (\\${n})`;
			i++;
			continue;
		}
		if (c === '[' && !inClass) inClass = true;
		else if (c === ']' && inClass) inClass = false;
	}
	return null;
}

function mcpRoot(schema) {
	if (!isObj(schema)) return [violation('mcp-root-object', '', `inputSchema is ${schema === null ? 'null' : Array.isArray(schema) ? 'an array' : typeof schema}, not a JSON Schema object`)];
	if (schema.type !== 'object') return [violation('mcp-root-object', '/type', `root type is ${JSON.stringify(schema.type)}; MCP requires "object"`)];
	return [];
}

function xaiRules(schema) {
	const out = [];
	if (isObj(schema)) {
		const t = schema.type;
		const unionOnly = t === undefined && (Array.isArray(schema.anyOf) || Array.isArray(schema.oneOf));
		if (Array.isArray(t) && t.includes('null')) out.push(violation('xai-root-object', '/type', `root is nullable (${JSON.stringify(t)}); xAI rejects a nullable root`));
		else if (t !== 'object' && !unionOnly) out.push(violation('xai-root-object', '/type', `root type is ${JSON.stringify(t)}; xAI needs "object" or a union of objects`));
		for (const k of ['anyOf', 'oneOf']) {
			if (!Array.isArray(schema[k])) continue;
			schema[k].forEach((branch, i) => {
				if (!isObjectTyped(branch)) out.push(violation('xai-root-object', `/${k}/${i}`, `root ${k} branch ${i} is not type "object"; xAI rejects a root union with a non-object branch`));
			});
		}
	}
	walk(schema, (s, path) => {
		for (const k of ['enum', 'anyOf', 'oneOf', 'allOf']) {
			if (Array.isArray(s[k]) && s[k].length === 0) out.push(violation('xai-empty-combinator', `${path}/${k}`, `${k} has zero entries`));
		}
		if (isObj(s.properties)) {
			for (const [name, sub] of Object.entries(s.properties)) {
				if (sub === false) out.push(violation('xai-false-property', `${path}/properties/${escapePointer(name)}`, `property "${name}" has the schema false`));
			}
		}
		if (Array.isArray(s.items)) out.push(violation('xai-items-array', `${path}/items`, 'items is an array; use prefixItems for a tuple'));
		if (s.pattern !== undefined) {
			const problem = xaiPatternProblem(s.pattern);
			if (problem) out.push(violation('xai-pattern', `${path}/pattern`, `pattern ${JSON.stringify(s.pattern)} ${problem}`));
		}
	});
	return out;
}

function openaiRules(schema) {
	if (!isObj(schema)) return [];
	const out = [];
	if (schema.type !== 'object') out.push(violation('openai-root-object', '/type', `root type is ${JSON.stringify(schema.type)}; OpenAI needs "object"`));
	if (Object.hasOwn(schema, 'anyOf')) out.push(violation('openai-root-object', '/anyOf', 'root carries anyOf; OpenAI rejects a root union'));
	return out;
}

function geminiRules(schema) {
	if (!isObj(schema) || schema.type === 'object') return [];
	return [violation('gemini-root-object', '/type', `root type is ${JSON.stringify(schema.type)}; Gemini's parametersJsonSchema must describe an object`)];
}

function anthropicRules(schema) {
	if (!isObj(schema) || schema.type === 'object') return [];
	return [violation('anthropic-root-object', '/type', `root type is ${JSON.stringify(schema.type)}; Anthropic's input_schema must be type "object"`)];
}

const SCHEMA_RULES = { xai: xaiRules, openai: openaiRules, gemini: geminiRules, anthropic: anthropicRules };

/**
 * Violations of `client`'s documented rules in one tool input schema.
 * @param {unknown} schema the tool's published inputSchema
 * @param {'xai'|'openai'|'gemini'|'anthropic'} client
 * @returns {Array<{ path: string, rule: string, message: string, url: string }>}
 *   path is a JSON Pointer into the schema ('' is the root)
 */
export function checkToolSchema(schema, client) {
	assertClient(client);
	const root = mcpRoot(schema);
	// A non-object root fails every provider's root rule for the same reason;
	// report it once, under the client's own rule when it has one.
	const own = SCHEMA_RULES[client](schema);
	if (root.length && own.some((v) => v.rule.endsWith('-root-object'))) return own;
	return [...root, ...own];
}

/** Violations for one tool: its name rules plus its inputSchema. Paths into the schema start with /inputSchema. */
export function checkTool(tool, client) {
	assertClient(client);
	const name = String(tool?.name ?? '');
	const out = [];
	if (client === 'gemini' && !GEMINI_NAME_RE.test(name)) out.push(violation('gemini-name', '/name', `tool name "${name}" is not 1 to 128 of a-z, A-Z, 0-9, _ : . -`));
	if (client === 'anthropic' && !ANTHROPIC_NAME_RE.test(name)) out.push(violation('anthropic-name', '/name', `tool name "${name}" does not match ^[a-zA-Z0-9_-]{1,128}$`));
	for (const v of checkToolSchema(tool?.inputSchema, client)) out.push({ ...v, path: `/inputSchema${v.path}` });
	return out;
}

/**
 * Violations for a whole tools/list catalog, as one client would receive it.
 * @returns {Array<{ tool: string|null, path: string, rule: string, message: string, url: string }>}
 */
export function checkToolCatalog(tools, client) {
	assertClient(client);
	const list = Array.isArray(tools) ? tools : [];
	const out = [];
	if (client === 'xai' && list.length > XAI_MAX_TOOLS) out.push({ tool: null, ...violation('xai-tool-count', '', `${list.length} tools; xAI accepts at most ${XAI_MAX_TOOLS} in one request`) });
	for (const t of list) for (const v of checkTool(t, client)) out.push({ tool: t?.name ?? null, ...v });
	return out;
}
