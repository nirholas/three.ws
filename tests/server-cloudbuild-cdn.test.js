// The API's deploy config decides whether Cloud CDN can hold its responses.
// With Cloud Run session affinity on, every response to a request without the
// GAESA cookie carries `Set-Cookie: GAESA=...`, and Cloud CDN never stores a
// response that sets a cookie. On 2026-12-05 that kept crawlers, API and MCP
// clients and every first visit off the edge, immutable /assets/ chunks
// included, so each one was a billed Cloud Run request. `gcloud run deploy`
// keeps whatever affinity the service already has, so only an explicit flag in
// the deploy step stops it drifting back on.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const config = readFileSync(path.join(process.cwd(), 'server', 'cloudbuild.yaml'), 'utf8');
const deployStep = config.slice(config.indexOf('- id: deploy'), config.indexOf('substitutions:'));

describe('three-ws-api deploy step', () => {
	it('exists and deploys the API service', () => {
		expect(deployStep).toContain("'three-ws-api'");
	});

	it('pins session affinity off so responses stay edge-cacheable', () => {
		expect(deployStep).toContain("'--no-session-affinity'");
		expect(deployStep).not.toMatch(/'--session-affinity'/);
	});
});
