// Forge (/api/x402/forge): the machine-readable contract agents call from.
//
// Issue #580. Two schemas an agent reads before paying described jobs the
// handler cannot complete and rejected responses the handler really sends:
//   1. The POST request body in /openapi.json had no "exactly one input" rule,
//      so `{}` and `{"tier":"high"}` validated as generation inputs. They earn a
//      free 402 quote (a price probe), but once paid the handler answers
//      400 missing_input, so they are not executable jobs.
//   2. The 200 response in /openapi.json required string job_id and poll_url,
//      while an inline completion returns both as null with glb_url. The shared
//      listing schema went the other way and required only status, so a "done"
//      answer with no GLB, or a "queued" one with no poll handle, also passed.
// Both documents now carry the same branches: queued needs a job_id and a
// poll_url, done needs a glb_url, and the request names exactly one input.

import { describe, it, expect } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

import { buildOpenApiDoc } from '../api/openapi-json.js';
import { FORGE_INPUT_SCHEMA, FORGE_OUTPUT_SCHEMA } from '../api/_lib/forge-listing.js';

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

const doc = buildOpenApiDoc('https://three.ws');
const post = doc.paths['/api/x402/forge'].post;
const openapiRequest = post.requestBody.content['application/json'].schema;
const openapiResponse = post.responses[200].content['application/json'].schema;

const IMG = 'https://example.com/front.png';
const GLB = 'https://cdn.three.ws/forge/model.glb';

const requestSchemas = [
	['openapi.json POST body', openapiRequest],
	['listing input schema', FORGE_INPUT_SCHEMA],
];
const responseSchemas = [
	['openapi.json 200 body', openapiResponse],
	['listing output schema', FORGE_OUTPUT_SCHEMA],
];

describe.each(requestSchemas)('%s accepts only executable jobs', (_name, schema) => {
	const valid = ajv.compile(schema);

	it('accepts a text prompt alone', () => {
		expect(valid({ prompt: 'a brass steampunk owl', tier: 'high' })).toBe(true);
	});

	it('accepts reference images alone', () => {
		expect(valid({ image_urls: [IMG], tier: 'draft' })).toBe(true);
	});

	it('rejects an empty body (a price probe, not a job)', () => {
		expect(valid({})).toBe(false);
	});

	it('rejects a tier with no input (paid handler answers missing_input)', () => {
		expect(valid({ tier: 'high' })).toBe(false);
	});

	it('rejects a prompt and images together', () => {
		expect(valid({ prompt: 'a brass steampunk owl', image_urls: [IMG] })).toBe(false);
	});

	it('rejects a non-https reference image (handler answers invalid_image_urls)', () => {
		expect(valid({ image_urls: ['http://example.com/front.png'] })).toBe(false);
	});
});

describe.each(responseSchemas)('%s matches what the handler returns', (_name, schema) => {
	const valid = ajv.compile(schema);

	it('accepts a queued job with a job token and poll url', () => {
		expect(
			valid({
				job_id: 'f1.abc.sig',
				status: 'queued',
				poll_url: '/api/forge?job=f1.abc.sig',
				mode: 'text_to_3d',
				tier: 'standard',
				backend: 'trellis_selfhost',
				eta_seconds: 22,
			}),
		).toBe(true);
	});

	it('accepts the inline completion shape (null handles, glb_url set)', () => {
		expect(
			valid({
				job_id: null,
				status: 'done',
				poll_url: null,
				glb_url: GLB,
				mode: 'text_to_3d',
				tier: 'draft',
				backend: 'nvidia',
			}),
		).toBe(true);
	});

	it('rejects a done answer that carries no GLB', () => {
		expect(valid({ job_id: 'f1.abc.sig', status: 'done', poll_url: '/api/forge?job=f1.abc.sig' })).toBe(false);
	});

	it('rejects a queued answer with no job token to poll', () => {
		expect(valid({ job_id: null, status: 'queued', poll_url: null })).toBe(false);
	});

	it('rejects a queued answer with an empty job token', () => {
		expect(valid({ job_id: '', status: 'queued', poll_url: '' })).toBe(false);
	});
});

describe('openapi.json forge POST stays in step with the shared listing', () => {
	it('advertises the same request and response schemas as the 402 listing', () => {
		expect(openapiRequest).toEqual(FORGE_INPUT_SCHEMA);
		expect(openapiResponse).toEqual(FORGE_OUTPUT_SCHEMA);
	});

	it('keeps the request body optional so the empty unsigned price probe stays documented', () => {
		expect(post.requestBody.required).toBe(false);
	});
});
