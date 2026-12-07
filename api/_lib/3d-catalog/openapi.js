// @ts-check
// Build a real OpenAPI 3.1 document FROM the free 3D API catalog entries.
//
// The catalog (see ./index.js) is the single source of truth; this renders it
// into the spec agents and tooling (Swagger UI, openapi-generator, LangChain's
// OpenAPI toolkit) consume. Every path, parameter, requestBody, and response
// schema comes from an entry's normalized `path` / `methods` / `inputSchema` /
// `outputSchema`, nothing is hand-maintained, so the spec can never drift from
// what `/api/3d` lists.
//
// An entry may also carry its full written contract, rendered when present:
//   requestHeaders   header parameters (e.g. Idempotency-Key)
//   errors           { <status>: { description, codes[] } }: every error code the
//                    handler writes, each answered with the shared Error schema
//   responseHeaders  { <status>: { <Header>: description } }
//   poll             a second, GET operation on the same path (submit-then-poll),
//                    with its own parameters, errors and headers
// Entries without `errors` keep the generic 400/401/429/502 responses.
//
// Method-aware: entries carry a `methods` array. A GET emits the input schema as
// query/path `parameters`; a POST/PUT/PATCH emits it as a JSON `requestBody`.
// This mirrors the real endpoints: inspect is GET+POST, generate is POST plus its poll GET.

/** @param {string} path @returns {Set<string>} names of `{templated}` segments */
function pathParamNames(path) {
	const names = new Set();
	const re = /\{([^}]+)\}/g;
	let m;
	while ((m = re.exec(path))) names.add(m[1]);
	return names;
}

/** Normalize one property descriptor into an OpenAPI Schema Object. */
function toSchema(prop) {
	if (!prop || typeof prop !== 'object') return { type: 'string' };
	const { description, example, required, ...schema } = prop;
	if (!schema.type && !schema.oneOf && !schema.anyOf && !schema.$ref) schema.type = 'string';
	return schema;
}

/**
 * Convert an entry's `inputSchema` into an OpenAPI `parameters` array (for GET).
 * Accepts either a JSON-Schema object or an array of OpenAPI parameter objects.
 * @param {any} inputSchema
 * @param {Set<string>} inPath
 * @returns {Array<object>}
 */
function toParameters(inputSchema, inPath) {
	if (!inputSchema) {
		return [...inPath].map((name) => ({
			name,
			in: 'path',
			required: true,
			schema: { type: 'string' },
		}));
	}

	if (Array.isArray(inputSchema)) {
		return inputSchema
			.filter((p) => p && typeof p === 'object' && typeof p.name === 'string')
			.map((p) => ({
				name: p.name,
				in: p.in || (inPath.has(p.name) ? 'path' : 'query'),
				required: p.required ?? inPath.has(p.name),
				...(p.description ? { description: p.description } : {}),
				schema: p.schema || toSchema(p),
				...(p.example !== undefined ? { example: p.example } : {}),
			}));
	}

	const properties =
		inputSchema.properties && typeof inputSchema.properties === 'object'
			? inputSchema.properties
			: {};
	const required = new Set(Array.isArray(inputSchema.required) ? inputSchema.required : []);
	const params = Object.entries(properties).map(([name, prop]) => {
		const isPath = inPath.has(name);
		const p = /** @type {any} */ (prop || {});
		return {
			name,
			in: isPath ? 'path' : 'query',
			required: isPath || required.has(name),
			...(p.description ? { description: p.description } : {}),
			schema: toSchema(p),
			...(p.example !== undefined ? { example: p.example } : {}),
		};
	});
	for (const name of inPath) {
		if (!params.some((p) => p.name === name)) {
			params.push({ name, in: 'path', required: true, schema: { type: 'string' } });
		}
	}
	return params;
}

/** Build a JSON requestBody (for POST/PUT/PATCH) from an entry's inputSchema. */
function toRequestBody(inputSchema, requestBodyOverride) {
	if (requestBodyOverride && typeof requestBodyOverride === 'object') return requestBodyOverride;
	if (!inputSchema || typeof inputSchema !== 'object' || Array.isArray(inputSchema)) return null;
	const schema =
		inputSchema.type || inputSchema.properties || inputSchema.$ref
			? inputSchema
			: { type: 'object', properties: inputSchema };
	return {
		required: Array.isArray(inputSchema.required) && inputSchema.required.length > 0,
		content: { 'application/json': { schema } },
	};
}

/** Build the response schema for an entry from its `outputSchema`. */
function toResponseSchema(outputSchema) {
	if (outputSchema && typeof outputSchema === 'object') {
		if (outputSchema.type || outputSchema.properties || outputSchema.$ref) return outputSchema;
		return { type: 'object', properties: outputSchema };
	}
	return { type: 'object', additionalProperties: true };
}

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);

// Headers every throttle and auth failure carries, whatever the entry says.
const STANDARD_ERROR_HEADERS = {
	401: { 'WWW-Authenticate': 'Bearer challenge naming the realm.' },
	409: { 'Retry-After': 'Seconds to wait before retrying (also `retry_after` in the body).' },
	429: {
		'Retry-After': 'Seconds to wait before retrying (also `retry_after` in the body).',
		'RateLimit-Limit': 'Requests allowed in the window.',
		'RateLimit-Remaining': 'Requests left in the window.',
		'RateLimit-Reset': 'Seconds until the window resets.',
	},
};

/** @param {Record<string, string> | undefined} map @returns {Record<string, object> | undefined} */
function toHeaders(map) {
	if (!map || typeof map !== 'object') return undefined;
	const out = {};
	for (const [name, description] of Object.entries(map)) {
		out[name] = {
			description: String(description),
			schema: name === 'Idempotent-Replayed' ? { type: 'string', enum: ['true'] } : name.startsWith('Retry') || name.startsWith('RateLimit') ? { type: 'integer' } : { type: 'string' },
		};
	}
	return Object.keys(out).length ? out : undefined;
}

/** The JSON body of every failure: a stable code and one sentence. */
function errorSchema(codes) {
	return {
		type: 'object',
		required: ['error', 'message'],
		properties: {
			error: { type: 'string', enum: codes, description: 'Stable machine code. Branch on this.' },
			message: { type: 'string', description: 'One sentence a person can act on. Wording may change.' },
			field: { type: 'string', description: 'The request field at fault, on validation errors.' },
			retry_after: { type: 'integer', description: 'Seconds to wait, on 409 and 429. Equals the Retry-After header.' },
		},
	};
}

/**
 * Render an entry's (or poll's) `errors` map into OpenAPI responses.
 * @param {Record<string, { description?: string, codes?: string[] }>} errors
 */
function toErrorResponses(errors) {
	const out = {};
	for (const [status, spec] of Object.entries(errors)) {
		const codes = Array.isArray(spec?.codes) ? spec.codes.map(String) : [];
		const headers = toHeaders(STANDARD_ERROR_HEADERS[status]);
		out[status] = {
			description: spec?.description || `Error ${status}.`,
			...(headers ? { headers } : {}),
			content: { 'application/json': { schema: errorSchema(codes) } },
		};
	}
	return out;
}

/** Header parameters from an entry's `requestHeaders`. */
function toHeaderParameters(requestHeaders) {
	if (!Array.isArray(requestHeaders)) return [];
	return requestHeaders
		.filter((h) => h && typeof h.name === 'string')
		.map((h) => ({
			name: h.name,
			in: 'header',
			required: h.required === true,
			...(h.description ? { description: h.description } : {}),
			schema: h.schema || { type: 'string' },
			...(h.example !== undefined ? { example: h.example } : {}),
		}));
}

/** The 200 response, with any headers the entry documents for it. */
function okResponse(description, outputSchema, example, headersMap) {
	const headers = toHeaders(headersMap);
	return {
		description,
		...(headers ? { headers } : {}),
		content: {
			'application/json': {
				schema: toResponseSchema(outputSchema),
				...(example !== undefined && example !== null ? { example } : {}),
			},
		},
	};
}

/**
 * @param {Array<any>} entries normalized 3d-catalog entries
 * @param {{ origin?: string, version?: string }} [opts]
 * @returns {object} OpenAPI 3.1 document
 */
export function buildOpenApiDoc(entries, { origin = 'https://three.ws', version = '1.0.0' } = {}) {
	/** @type {Record<string, any>} */
	const paths = {};

	for (const e of entries) {
		const inPath = pathParamNames(e.path);
		const methods = Array.isArray(e.methods) && e.methods.length ? e.methods : ['GET'];
		if (!paths[e.path]) paths[e.path] = {};

		for (const method of methods) {
			const isBody = BODY_METHODS.has(method);
			const op = {
				operationId: methods.length > 1 ? `${e.slug}_${method.toLowerCase()}` : e.slug,
				summary: e.title || e.slug,
				...(e.description || e.summary ? { description: e.description || e.summary } : {}),
				tags: ['3d'],
				...(isBody
					? {
							...(toRequestBody(e.inputSchema, e.requestBody)
								? { requestBody: toRequestBody(e.inputSchema, e.requestBody) }
								: {}),
							parameters: [...inPath].map((name) => ({
								name,
								in: 'path',
								required: true,
								schema: { type: 'string' },
							})),
						}
					: { parameters: toParameters(e.inputSchema, inPath) }),
				...(e.account ? { security: [{ bearerAuth: [] }] } : {}),
				responses: {
					200: okResponse(
						e.summary || `${e.title || e.slug} response`,
						e.outputSchema,
						e.example,
						e.responseHeaders?.[200],
					),
					...(e.errors
						? toErrorResponses(e.errors)
						: {
								400: { description: 'Invalid or missing input.' },
								...(e.account
									? { 401: { description: 'sign_in_required: send a three.ws API key as a Bearer token, or sign in. Accounts are free.' } }
									: {}),
								429: { description: 'Rate limited: retry after the `Retry-After` header.' },
								502: { description: 'Upstream fetch or generation backend failed.' },
							}),
				},
			};
			const headerParams = toHeaderParameters(e.requestHeaders);
			if (headerParams.length) op.parameters = [...op.parameters, ...headerParams];
			paths[e.path][method.toLowerCase()] = op;
		}

		// Submit-then-poll: the poll is a GET on the same path. Emitted only when
		// the entry describes its parameters and the entry does not already own GET.
		const poll = e.poll;
		if (poll && Array.isArray(poll.parameters) && !methods.includes('GET')) {
			paths[e.path].get = {
				operationId: poll.operationId || `${e.slug}_poll`,
				summary: poll.summary || `${e.title || e.slug}: poll`,
				...(poll.description ? { description: poll.description } : {}),
				tags: ['3d'],
				parameters: toParameters(poll.parameters, inPath),
				responses: {
					200: okResponse(
						poll.summary || `${e.title || e.slug} poll response`,
						poll.outputSchema || e.outputSchema,
						poll.example,
						poll.responseHeaders?.[200],
					),
					...(poll.errors ? toErrorResponses(poll.errors) : {}),
				},
			};
		}
	}

	return {
		openapi: '3.1.0',
		info: {
			title: 'three.ws 3D API',
			version,
			description:
				'A free 3D API for AI agents: turn text into a real GLB model and ' +
				'validate/optimize any glTF/GLB, all from one origin. Inspecting, diffing ' +
				'and print prep need no key. Making a model needs a free three.ws account: ' +
				'send its API key as a Bearer token (operations marked with bearerAuth). ' +
				'Free draft generation and inspection funnel to paid Forge Pro quality ' +
				'tiers and Rigged Avatars. See https://three.ws/docs/3d-api.',
			contact: { name: 'three.ws', url: 'https://three.ws', email: 'support@three.ws' },
			license: { name: 'Free to use', url: 'https://three.ws/docs/3d-api' },
		},
		servers: [{ url: origin, description: 'three.ws production' }],
		tags: [{ name: '3d', description: 'Free text→3D (with an account) and keyless glTF/GLB inspection endpoints.' }],
		paths,
		components: {
			securitySchemes: {
				bearerAuth: {
					type: 'http',
					scheme: 'bearer',
					description: 'A three.ws API key (free account, make one at https://three.ws/dashboard/api-keys).',
				},
			},
		},
	};
}

/**
 * Minimal structural assertion used by tests and by any caller that wants to
 * fail fast on a malformed doc. Returns an array of problems (empty = valid).
 * @param {any} doc
 * @returns {string[]}
 */
export function validateOpenApiDoc(doc) {
	const problems = [];
	if (!doc || typeof doc !== 'object') return ['document is not an object'];
	if (doc.openapi !== '3.1.0') problems.push(`openapi must be "3.1.0", got ${doc.openapi}`);
	if (!doc.info || typeof doc.info !== 'object') problems.push('info object missing');
	else {
		if (!doc.info.title) problems.push('info.title missing');
		if (!doc.info.version) problems.push('info.version missing');
	}
	if (!doc.paths || typeof doc.paths !== 'object') problems.push('paths object missing');
	else {
		for (const [p, item] of Object.entries(doc.paths)) {
			if (!p.startsWith('/')) problems.push(`path "${p}" must start with "/"`);
			for (const [verb, op] of Object.entries(/** @type {any} */ (item))) {
				if (!HTTP_VERBS.has(verb)) continue;
				const o = /** @type {any} */ (op);
				if (!o.responses || typeof o.responses !== 'object')
					problems.push(`${verb.toUpperCase()} ${p}: responses missing`);
				if (verb === 'get' && !Array.isArray(o.parameters))
					problems.push(`GET ${p}: parameters must be an array`);
			}
		}
	}
	return problems;
}

const HTTP_VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
