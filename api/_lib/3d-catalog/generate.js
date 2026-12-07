// 3D API catalog entry: free text-to-3D generation.
//
// Consumed by the /api/3d index + OpenAPI assembler (api/_lib/3d-catalog/index.js,
// prompt 14), which globs this directory. Same entry shape as the crypto catalog
// (slug / method / path / title / summary / inputSchema / outputSchema / example),
// so the two free APIs render identically. Stands alone with zero dependency on
// the assembler existing yet.

export default {
	slug: 'generate',
	method: 'POST',
	path: '/api/3d/generate',
	title: 'Text → 3D (free draft)',
	summary:
		'Turn a text prompt into a real textured GLB model. Free with a three.ws account: send ' +
		'`Authorization: Bearer <API key>` (make one at /dashboard/api-keys) or a signed-in session. ' +
		'Unsigned callers get 401 sign_in_required. Models are saved unlisted to the account. ' +
		'The draft/NIM tier (single-subject, draft-fidelity geometry, no rigging); ' +
		'higher quality + rigging live behind paid Forge Pro and Rigged Avatars. ' +
		'Returns the GLB inline when the draft finishes fast, otherwise a job token to poll ' +
		'at GET /api/3d/generate?job=<id>.',
	free: true,
	keyless: false,
	account: true,
	// `additionalProperties: false` is enforced: the handler refuses any other
	// field with 400 unknown_field naming it (api/3d/generate.js REQUEST_FIELDS).
	inputSchema: {
		type: 'object',
		required: ['prompt'],
		additionalProperties: false,
		properties: {
			prompt: {
				type: 'string',
				minLength: 3,
				maxLength: 1000,
				description:
					'One subject to model, e.g. "a small ceramic robot figurine". Trimmed before the length check.',
			},
			format: {
				type: 'string',
				enum: ['glb'],
				default: 'glb',
				description: 'Output format. The free lane returns GLB only.',
			},
		},
	},
	requestHeaders: [
		{
			name: 'Idempotency-Key',
			required: false,
			description:
				'Any unique string up to 200 characters. A retry with the same key and body, from the same account, ' +
				'within 24 hours returns the first job (with `Idempotent-Replayed: true`) instead of starting a second ' +
				'generation. While the first request is still running a repeat answers 409 idempotency_in_progress; ' +
				'the same key with a different body answers 422 idempotency_key_reused. A failed first call releases the key.',
			schema: { type: 'string', maxLength: 200 },
			example: '7f9c2ba4-e88f-4e0b-9a4e-2f0c9d6b1a10',
		},
	],
	outputSchema: {
		type: 'object',
		properties: {
			status: {
				type: 'string',
				enum: ['done', 'pending', 'error'],
				description: 'The three-way outcome to branch on. `state` gives the finer lifecycle.',
			},
			state: {
				type: 'string',
				enum: ['queued', 'running', 'done', 'failed'],
				description:
					'queued: waiting for a GPU worker (possibly a cold boot). running: generating. done: the GLB is ready. ' +
					'failed: the lane gave up (status=error); nothing was charged.',
			},
			glbUrl: {
				type: 'string',
				description: 'Durable URL to the generated GLB (when status=done).',
			},
			viewerUrl: {
				type: 'string',
				description: 'three.ws viewer link for the GLB (when status=done).',
			},
			arUrl: {
				type: 'string',
				description:
					'Place-in-your-room AR launch link (when status=done). On a phone it opens AR directly ' +
					'(Scene Viewer on Android, Quick Look on iOS); on desktop it falls back to the viewer.',
			},
			job: { type: 'string', description: 'Opaque job token to poll (when status=pending).' },
			poll: {
				type: 'string',
				description:
					'GET this URL to poll the job (when status=pending). Carries the prompt as `title` to label the AR/viewer pages.',
			},
			retryAfter: {
				type: 'integer',
				description:
					'Recommended seconds to wait before the next poll (when status=pending). Also sent as the Retry-After header. ' +
					'Honor it to stay under the poll rate limit and spare the shared free GPU lane.',
			},
			etaSeconds: {
				type: 'integer',
				description:
					'Estimated total seconds for the job (when status=pending), when the lane reports one.',
			},
			elapsedSeconds: {
				type: 'integer',
				description: 'Seconds since the job was accepted, on a poll, when the lane reports it.',
			},
			etaRemainingSeconds: {
				type: 'integer',
				description: 'Estimated seconds left, on a poll, when the lane reports it. No lane reports a percentage.',
			},
			coldStart: {
				type: 'boolean',
				description: 'Present and true while the job waits for a GPU worker to boot.',
			},
			coldStartSeconds: {
				type: 'integer',
				description: 'Typical boot time of that worker, in seconds, when coldStart is true.',
			},
			creationId: {
				type: 'string',
				description:
					'Stable forge creation handle for correlating/dedup and referencing the generation across calls.',
			},
			error: {
				type: 'string',
				description: 'Actionable message (when status=error). Free lane: no charge.',
			},
			upgrade: {
				type: 'object',
				description: 'Where to go for higher quality or rigging (on done and error answers).',
			},
			format: { type: 'string', enum: ['glb'] },
			tier: { type: 'string', enum: ['draft'] },
			free: { type: 'boolean' },
		},
	},
	// Response headers per status, beyond Content-Type.
	responseHeaders: {
		200: {
			'Retry-After': 'On a pending answer: seconds to wait before polling (same as `retryAfter`).',
			'RateLimit-Limit': 'Free generations allowed per window for this account.',
			'RateLimit-Remaining': 'Free generations left in the current window.',
			'RateLimit-Reset': 'Seconds until the window resets.',
			'Idempotent-Replayed': '`true` when this answer is the stored first answer for a repeated Idempotency-Key.',
		},
	},
	// Every failure is JSON: { error: <code>, message: <sentence>, field?, retry_after? }.
	// The codes listed are every one the handler writes for this operation;
	// tests/api/3d-generate-contract.test.js reads them from the source and
	// fails if this list and the code disagree.
	errors: {
		400: {
			description:
				'The request is invalid. `field` names the problem: body (not JSON, not an object), an unknown field, prompt, format.',
			codes: [
				'bad_request',
				'invalid_body',
				'unknown_field',
				'invalid_prompt',
				'unsupported_format',
				'invalid_idempotency_key',
			],
		},
		401: {
			description:
				'sign_in_required: send a three.ws API key as a Bearer token, or sign in. Accounts are free. Carries sign_in_url and api_keys_url.',
			codes: ['sign_in_required'],
		},
		409: {
			description: 'A request with this Idempotency-Key is still running. Retry after Retry-After seconds to get its answer.',
			codes: ['idempotency_in_progress'],
		},
		413: { description: 'The body is larger than 8000 bytes.', codes: ['payload_too_large'] },
		415: { description: 'The body is not sent as application/json.', codes: ['unsupported_media_type'] },
		422: {
			description: 'This Idempotency-Key was already used with a different body. Use a new key.',
			codes: ['idempotency_key_reused'],
		},
		429: {
			description:
				'The account used its free generations for this window, or the free GPU lane is saturated. Wait Retry-After seconds (also `retry_after`).',
			codes: ['rate_limited'],
		},
		502: {
			description: 'The 3D lane could not start this job. Nothing was charged; retry in a minute.',
			codes: ['generation_failed'],
		},
		503: {
			description:
				'not_configured: no free 3D lane is available on this deployment right now. lane_timeout: the lane took too long to accept the job; retry.',
			codes: ['not_configured', 'lane_timeout'],
		},
	},
	poll: {
		method: 'GET',
		operationId: 'generate_poll',
		path: '/api/3d/generate?job={job}&title={title}',
		summary: 'Text to 3D: poll a generation job',
		description:
			'Poll a job returned by POST /api/3d/generate. Needs no key: the job token is the capability. ' +
			'Answers status pending (state queued or running, with elapsedSeconds and etaRemainingSeconds when known) ' +
			'until the model is ready, then status done with glbUrl, viewerUrl and arUrl, or status error (state failed). ' +
			'While pending, wait `retryAfter` seconds (also the Retry-After header) between polls. ' +
			'`title` is optional and labels the AR/viewer pages; the pending response embeds it in `poll` already.',
		parameters: [
			{
				name: 'job',
				in: 'query',
				required: true,
				description: 'The `job` token from the POST response.',
				// No example on purpose: only a token this deployment issued is valid,
				// so a sample value could only ever answer 404.
				schema: { type: 'string', minLength: 8, maxLength: 1024 },
			},
			{
				name: 'title',
				in: 'query',
				required: false,
				description: 'Optional label for the viewer and AR pages, usually the prompt. Up to 120 characters are used.',
				schema: { type: 'string' },
				example: 'a small ceramic robot figurine',
			},
		],
		responseHeaders: {
			200: { 'Retry-After': 'On a pending answer: seconds to wait before polling again.' },
		},
		errors: {
			400: {
				description: 'missing_job: no `job` parameter. invalid_job: the value is not shaped like a job token.',
				codes: ['missing_job', 'invalid_job'],
			},
			404: {
				description:
					'No job with this id exists here: it was never issued by this deployment, or it expired (tokens last 7 days).',
				codes: ['job_not_found'],
			},
			429: {
				description: 'Polling too fast. Wait Retry-After seconds (also `retry_after`).',
				codes: ['rate_limited'],
			},
			503: {
				description: 'The 3D lane that holds this job is not available on this deployment right now.',
				codes: ['not_configured'],
			},
		},
	},
	example: {
		request: {
			method: 'POST',
			path: '/api/3d/generate',
			body: { prompt: 'a small ceramic robot figurine' },
		},
		response: {
			status: 'pending',
			job: 'f1.eyJwIjoibnZpZGlhIiwiayI6InRleHQiLCJ0IjoibmltLXRhc2stMTIzIn0.c2ln',
			poll: '/api/3d/generate?job=f1.eyJwIjoibnZpZGlhIiwiayI6InRleHQiLCJ0IjoibmltLXRhc2stMTIzIn0.c2ln&title=a%20small%20ceramic%20robot%20figurine',
			retryAfter: 5,
			etaSeconds: 20,
			creationId: 'a1b2c3d4-0000-4000-8000-000000000002',
			format: 'glb',
			tier: 'draft',
			free: true,
		},
	},
	paidTiers: [
		{
			name: 'Forge Pro',
			path: '/api/x402/forge',
			why: 'Higher polygon budgets + PBR textures, quality tiers.',
		},
		{
			name: 'Rigged Avatars',
			path: '/api/forge?action=rig',
			why: 'Animation-ready skeleton + skin weights.',
		},
	],
	useCase:
		'An agent building a game, a scene, or an NFT needs a 3D model from a text prompt, free on its three.ws account. ' +
		'It calls this to draft geometry, then upgrades to Forge Pro or Rigged Avatars when it needs production quality.',
};
