// Classification contract for the production triage monitor. Every signature
// added to KNOWN_SIGNATURES should get a case here: the monitor learning a
// benign pattern must never silently swallow a genuine fault that shares text.
import { describe, expect, it } from 'vitest';
import { buildFindings, classify, fleetFindings, logCoverage, readLogs, summarizePageCheckFailure } from '../scripts/gcp-triage.mjs';

describe('gcp-triage classify', () => {
	it('classifies the Colyseus stale-seat refusal as self-healing', () => {
		const sig = classify(
			'Error: seat reservation expired.\n    at WebSocketServer.onConnection (file:///app/node_modules/@colyseus/ws-transport/build/WebSocketTransport.mjs:79:15)',
			['three-ws-multiplayer'],
		);
		expect(sig?.id).toBe('colyseus-seat-expired');
		expect(sig?.class).toBe('self-healing');
	});

	it('classifies the model-rig r2.dev 404 traceback and keeps other 404s unclassified', () => {
		const line = "httpx.HTTPStatusError: Client error '404 Not Found' for url 'https://pub-abc123.r2.dev/u/x/draft-a/b.glb'";
		expect(classify(line, ['model-rig'])?.id).toBe('worker-r2-public-404');
		expect(classify("httpx.HTTPStatusError: Client error '404 Not Found' for url 'https://example.com/a.glb'", ['model-rig'])).toBeNull();
	});

	it('classifies the SRH abort only on three-ws-redis-proxy', () => {
		const line = 'Uncaught signal: 10, pid=54, tid=54, fault_addr=0.';
		const onProxy = classify(line, ['three-ws-redis-proxy']);
		expect(onProxy?.id).toBe('redis-proxy-srh-crash');
		expect(onProxy?.class).toBe('self-healing');
	});

	it('leaves the same signal line from any other service unclassified', () => {
		const line = 'Uncaught signal: 10, pid=54, tid=54, fault_addr=0.';
		expect(classify(line, ['three-ws-api'])).toBeNull();
		expect(classify(line, [])).toBeNull();
		expect(classify(line)).toBeNull();
	});

	it('still matches service-unscoped signatures without a services argument', () => {
		const sig = classify('db at storage cap (3072MB >= 3072MB)');
		expect(sig?.id).toBe('db-storage-cap');
	});

	it('classifies the cryptocurrency-cv AI chain exhaustion as owner-gated only on that service', () => {
		const line = 'AI provider groq unavailable (AIRateLimitError), trying next provider... rate-limited / out of quota (429)';
		const onCcv = classify(line, ['cryptocurrency-cv']);
		expect(onCcv?.id).toBe('ccv-ai-providers-unavailable');
		expect(onCcv?.class).toBe('owner');
		expect(classify(line, ['three-ws-api'])?.id).not.toBe('ccv-ai-providers-unavailable');
	});

	it('classifies a truncated body as the SSE stream timeout only on cryptocurrency-cv', () => {
		const line = 'Truncated response body. Usually implies that the request timed out or the application exited before the response was finished.';
		const onCcv = classify(line, ['cryptocurrency-cv']);
		expect(onCcv?.id).toBe('ccv-sse-stream-timeout');
		expect(onCcv?.class).toBe('self-healing');
		expect(classify(line, ['three-ws-api'])).toBeNull();
		expect(classify(line, [])).toBeNull();
	});

	it('classifies a truncated body as the MCP stream timeout only on clink-fun', () => {
		const line = 'Truncated response body. Usually implies that the request timed out or the application exited before the response was finished.';
		const onClink = classify(line, ['clink-fun']);
		expect(onClink?.id).toBe('clink-mcp-stream-timeout');
		expect(onClink?.class).toBe('self-healing');
		expect(classify(line, ['three-ws-api'])).toBeNull();
		expect(classify(line, [])).toBeNull();
	});

	it('classifies the creator-rewards on-chain fallback as self-healing only on pumpfun-creator-rewards', () => {
		const line = '[fees] pump.fun unavailable (pump.fun returned a Cloudflare bot challenge (403)); answering from the cluster';
		const hit = classify(line, ['pumpfun-creator-rewards']);
		expect(hit?.id).toBe('creator-rewards-onchain-fallback');
		expect(hit?.class).toBe('self-healing');
		expect(classify(line, ['three-ws-api'])).toBeNull();
	});

	it('classifies a dead news feed as self-healing only on crypto-data-aggregator', () => {
		const line = '[news] PANews unavailable: timeout after 8000ms (serving 20 last-good items)';
		const hit = classify(line, ['crypto-data-aggregator']);
		expect(hit?.id).toBe('cda-news-feed-unavailable');
		expect(hit?.class).toBe('self-healing');
		expect(classify(line, ['three-ws-api'])).toBeNull();
	});

	it('classifies a bare SIGKILL as the trellis OOM only on model-trellis', () => {
		const line = 'Container terminated on signal 9.';
		const onTrellis = classify(line, ['model-trellis']);
		expect(onTrellis?.id).toBe('gpu-worker-sigkill');
		expect(onTrellis?.class).toBe('investigate');
		expect(classify(line, ['three-ws-api'])).toBeNull();
		expect(classify(line, ['model-hunyuan3d-21-rtx'])).toBeNull();
	});

	// 2026-11-15: 50 of these in 14 days on model-triposg, every one printed
	// seconds after uvicorn's "Finished server process" and a glibc
	// "malloc_consolidate(): unaligned fastbin chunk detected", i.e. a native
	// heap abort while the interpreter tears down a scaled-in instance.
	it('classifies a SIGSEGV at triposg shutdown as self-healing only on model-triposg', () => {
		const line = 'Container terminated on signal 11.';
		const hit = classify(line, ['model-triposg']);
		expect(hit?.id).toBe('triposg-teardown-sigsegv');
		expect(hit?.class).toBe('self-healing');
		expect(classify(line, ['model-trellis'])).toBeNull();
		expect(classify(line, ['three-ws-api'])).toBeNull();
	});

	it('returns null for an unknown message', () => {
		expect(classify('some brand new failure nobody has seen', ['three-ws-api'])).toBeNull();
	});
});

describe('gcp-triage HTTP classification', () => {
	const request = ({ service = 'three-ws-api', status, path }) => ({
		resource: { labels: { service_name: service } },
		timestamp: '2026-09-15T00:00:00Z',
		httpRequest: {
			status,
			requestMethod: status === 503 ? 'POST' : 'GET',
			requestUrl: `https://three.ws${path}`,
			userAgent: 'browser',
		},
	});

	it('classifies the unconfigured and upstream-exhausted 503 families seen 2026-11-19', () => {
		const ids = [
			['/api/crypto/due-diligence', 'due-diligence-rpc-exhausted-503', 'self-healing'],
			['/api/sdp/v1/wallets', 'sdp-unconfigured-503', 'owner'],
			['/api/cad', 'cad-unconfigured-503', 'owner'],
		];
		for (const [path, id, cls] of ids) {
			const [finding] = buildFindings([request({ status: 503, path })]);
			expect(finding.signature).toBe(id);
			expect(finding.class).toBe(cls);
		}
	});

	it('classifies the switched-off liquidation collector 503 as owner-gated', () => {
		const [finding] = buildFindings([request({ status: 503, path: '/api/coin/liquidations' })]);
		expect(finding.signature).toBe('liquidation-collector-offline-503');
		expect(finding.class).toBe('owner');
	});

	it('classifies Forge upload storage rejection as owner-gated', () => {
		const [finding] = buildFindings([request({ status: 503, path: '/api/forge-upload' })]);
		expect(finding.signature).toBe('r2-upload-unavailable');
		expect(finding.class).toBe('owner');
	});

	it('classifies a cryptocurrency-cv AI route 503 as owner-gated', () => {
		const [finding] = buildFindings([request({ service: 'cryptocurrency-cv', status: 503, path: '/api/narratives' })]);
		expect(finding.signature).toBe('ccv-ai-providers-unavailable-503');
		expect(finding.class).toBe('owner');
	});

	it('leaves a cryptocurrency-cv 503 on a non-AI route for investigation', () => {
		const [finding] = buildFindings([request({ service: 'cryptocurrency-cv', status: 503, path: '/api/news' })]);
		expect(finding.signature).not.toBe('ccv-ai-providers-unavailable-503');
		expect(finding.class).toBe('investigate');
	});

	it('classifies pump curve fallback exhaustion as self-healing', () => {
		const [finding] = buildFindings([request({ status: 502, path: '/api/pump/curve' })]);
		expect(finding.signature).toBe('pump-curve-rpc-unavailable');
		expect(finding.class).toBe('self-healing');
	});

	it('classifies an exhausted price-history candle chain as env-action', () => {
		const [finding] = buildFindings([request({ status: 502, path: '/api/pump/price-history' })]);
		expect(finding.signature).toBe('pump-price-history-upstreams-502');
		expect(finding.class).toBe('env-action');
	});

	// 2026-10-15 deep sweep: /api/pump/trending 502'd twice with no app-level
	// crash log. api/pump/trending.js already retries Birdeye then pump.fun's
	// board through the shared cross-instance cache with a 10-minute stale
	// fallback (api/_lib/pump-feed-fetch.js), so a 502 only fires when both
	// upstreams are down AND no stale board survives anywhere: an honest
	// outage response, not a code fault.
	it('classifies a trending-feed double-upstream exhaustion as self-healing', () => {
		const [finding] = buildFindings([request({ status: 502, path: '/api/pump/trending' })]);
		expect(finding.signature).toBe('pump-trending-upstreams-502');
		expect(finding.class).toBe('self-healing');
	});

	// 2026-10-23 triage-lane sweep: /api/pump/coin 502'd once with no app-level
	// crash log; app logs showed pump.fun's own Cloudflare "Just a moment..."
	// challenge page for the mint, and handleCoin() in api/pump/[action].js
	// only 502s when that upstream rejection has no last-good cache to fall
	// back to: an honest outage response, not a code fault.
	it('classifies a single-coin lookup upstream rejection as self-healing', () => {
		const [finding] = buildFindings([request({ status: 502, path: '/api/pump/coin' })]);
		expect(finding.signature).toBe('pump-coin-lookup-upstream-502');
		expect(finding.class).toBe('self-healing');
	});

	// 2026-11-10 sweep: /api/pump-bounties/<id> and the list 502'd with
	// pump_go_upstream. livestream-api.pump.fun answered a Cloudflare managed
	// challenge (cf-mitigated: challenge) to every datacenter IP, so the 24h
	// last-good copy in cacheWrapLastGood was the only thing that could answer.
	it('classifies a pump.fun GO bounty upstream challenge as self-healing', () => {
		for (const path of [
			'/api/pump-bounties',
			'/api/pump-bounties/11e1d97d-f3b7-450d-b09b-368c9268d615',
			'/api/pump-bounties/stats',
		]) {
			const [finding] = buildFindings([request({ status: 502, path })]);
			expect(finding.signature).toBe('pump-bounties-upstream-challenge-502');
			expect(finding.class).toBe('self-healing');
		}
		// A 500 (not the designed 502) is still a code fault and must stay loud.
		const [stats] = buildFindings([request({ status: 500, path: '/api/pump-bounties/stats' })]);
		expect(stats.signature).not.toBe('pump-bounties-upstream-challenge-502');
	});

	// 2026-11-15: username and social-handle lookups have no on-chain fallback,
	// so while pump.fun's Cloudflare challenge is up they answer the designed
	// retryable 503. A 5xx other than 503, or any other path, stays loud.
	it('classifies the creator-rewards username 503 as self-healing', () => {
		for (const path of ['/api/fees', '/api/earnings']) {
			const [finding] = buildFindings([request({ service: 'pumpfun-creator-rewards', status: 503, path })]);
			expect(finding.signature).toBe('creator-rewards-username-blocked-503');
			expect(finding.class).toBe('self-healing');
		}
		const [crash] = buildFindings([request({ service: 'pumpfun-creator-rewards', status: 502, path: '/api/fees' })]);
		expect(crash.signature).not.toBe('creator-rewards-username-blocked-503');
	});

	// 2026-10-15 deep sweep: /api/v1/ai/text-to-3d 502'd ("lane_error") pinning
	// the NVIDIA NVCF TRELLIS backend, the same free-tier capacity flakiness
	// already tracked for /api/vision and /api/tts/synthesize under
	// three-ws-ai-providers-unavailable-5xx.
	it('classifies the free text-to-3d lane exhaustion under the same AI-providers signature', () => {
		const [finding] = buildFindings([request({ status: 502, path: '/api/v1/ai/text-to-3d' })]);
		expect(finding.signature).toBe('three-ws-ai-providers-unavailable-5xx');
		expect(finding.class).toBe('owner');
	});

	// 2026-10-24 triage-lane sweep: 21 /api/chat 503s in 6h, previously
	// unclassified (fell through to investigate) despite sharing the same
	// root cause as three-ws-ai-providers-unavailable-5xx (the GCP billing
	// hold blocking the vertex-gemini anchor, row 20 in
	// production-100-OWNER-ACTIONS.md).
	it('classifies a chat fallback-chain exhaustion as owner-gated', () => {
		const [finding] = buildFindings([request({ status: 503, path: '/api/chat' })]);
		expect(finding.signature).toBe('chat-fallback-chain-exhausted-503');
		expect(finding.class).toBe('owner');
	});

	it('classifies a holder-distribution RPC exhaustion 503 as self-healing', () => {
		const [finding] = buildFindings([request({ status: 503, path: '/api/crypto/holders' })]);
		expect(finding.signature).toBe('holders-rpc-exhausted-503');
		expect(finding.class).toBe('self-healing');
	});

	// 2026-10-15 deep sweep: a single /api/crypto/bonding 503 with zero matching
	// app-level error log lines fell through to `investigate` every sweep even
	// though api/crypto/bonding.js's own handler comment documents the 503 as
	// the designed free-API backoff contract (same upstream_down shape as
	// holders-rpc-exhausted-503 above, different route).
	it('classifies a bonding-curve upstream outage as self-healing', () => {
		const [finding] = buildFindings([request({ status: 503, path: '/api/crypto/bonding' })]);
		expect(finding.signature).toBe('bonding-upstream-unavailable-503');
		expect(finding.class).toBe('self-healing');
	});

	// 2026-10-12 triage-lane sweep: confirmed live against production that
	// /api/render/animate?avatar=<id> and GET /api/animations/clips/<id> both
	// 502 with the exact same root cause as the rest of the r2-downstream-5xx
	// family (curl of the avatar's own pub-*.r2.dev model_url returned 403,
	// matching healthz object_storage "down"). Both routes fetch an R2-hosted
	// GLB outside api/_lib/r2.js (fetchModel / getObjectBuffer), so neither
	// matched the existing path list and both fell through to `investigate`
	// every sweep even though nothing in the handler is broken.
	it('classifies an animated-render R2 fetch failure as the r2-downstream family', () => {
		const [finding] = buildFindings([request({ status: 502, path: '/api/render/animate' })]);
		expect(finding.signature).toBe('r2-downstream-5xx');
		expect(finding.class).toBe('owner');
	});

	it('classifies a clip-detail R2 fetch failure as the r2-downstream family', () => {
		const [finding] = buildFindings([
			request({ status: 502, path: '/api/animations/clips/345b05d0-f81e-4f6c-9df8-c3f73572716c' }),
		]);
		expect(finding.signature).toBe('r2-downstream-5xx');
		expect(finding.class).toBe('owner');
	});

	// 2026-10-15 deep sweep: remesh-service logged this exact traceback for a
	// mesh fetch hitting the R2 .r2.dev public-domain 403 (the same row-36
	// outage the HTTP-level r2-downstream-5xx family already tracks), but the
	// Python traceback's call-stack frames push the one line that actually
	// names the fault (httpx.HTTPStatusError ... 403 Forbidden ... r2.dev) past
	// byte 400, which is where buildFindings used to cut the classification
	// sample. The finding fell through to `investigate` every sweep even
	// though nothing in the worker is broken.
	const remeshR2Traceback = () => ({
		resource: { labels: { service_name: 'remesh-service' } },
		timestamp: '2026-10-15T00:00:05Z',
		severity: 'ERROR',
		textPayload: [
			'Traceback (most recent call last):',
			'  File "/app/main.py", line 741, in _process',
			'    artifacts, meta = await loop.run_in_executor(',
			'                      ^^^^^^^^^^^^^^^^^^^^^^^^^^^',
			'  File "/usr/local/lib/python3.11/concurrent/futures/thread.py", line 58, in run',
			'    result = self.fn(*self.args, **self.kwargs)',
			'             ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^',
			'  File "/app/main.py", line 701, in _run_processing',
			'    data, suffix = _fetch_mesh(mesh_url)',
			'                   ^^^^^^^^^^^^^^^^^^^^^',
			'  File "/app/main.py", line 142, in _fetch_mesh',
			'    data = fetch_remote_bytes(url, timeout=60, max_bytes=MAX_MESH_BYTES)',
			'           ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^',
			'  File "/app/worker_security.py", line 154, in fetch_remote_bytes',
			'    resp.raise_for_status()',
			'  File "/usr/local/lib/python3.11/site-packages/httpx/_models.py", line 763, in raise_for_status',
			'    raise HTTPStatusError(message, request=request, response=self)',
			"httpx.HTTPStatusError: Client error '403 Forbidden' for url 'https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/forge/2152b20cad96/fd0a25bf-ecfe-491a-9541-e805a7dc0cb3.glb'",
		].join('\n'),
	});

	it('classifies a GPU worker R2 .r2.dev 403 traceback as the r2-downstream family', () => {
		const [finding] = buildFindings([remeshR2Traceback()]);
		expect(finding.signature).toBe('r2-downstream-5xx');
		expect(finding.class).toBe('owner');
	});

	// 2026-10-25 deep sweep: /api/avatar/render and /api/avatar/capabilities
	// both fetch an avatar's own model_url (api/_lib/avatar-render.js's
	// renderAvatarImage, api/_lib/avatar-capabilities.js's inspectGlbCapabilities)
	// the same way /api/render/animate already does, but neither path was in
	// the r2-downstream-5xx list, so both fell through to `investigate` every
	// sweep during the R2 flap even though nothing in either handler is broken.
	it('classifies an avatar-render R2 fetch failure as the r2-downstream family', () => {
		const [finding] = buildFindings([request({ status: 502, path: '/api/avatar/render' })]);
		expect(finding.signature).toBe('r2-downstream-5xx');
		expect(finding.class).toBe('owner');
	});

	it('classifies an avatar-capabilities R2 fetch failure as the r2-downstream family', () => {
		const [finding] = buildFindings([request({ status: 502, path: '/api/avatar/capabilities' })]);
		expect(finding.signature).toBe('r2-downstream-5xx');
		expect(finding.class).toBe('owner');
	});
});

describe('gcp-triage page failure summary', () => {
	it('reports actual failures instead of the declared page total', () => {
		const summary = summarizePageCheckFailure(`
[check-pages] sweeping 822 declared pages against https://three.ws
[check-pages] 50/822…
[check-pages] 1 unreachable page(s) on https://three.ws:
[check-pages]   404  /contributors
[check-pages] The running revision is behind this checkout.
`);
		expect(summary.count).toBe(1);
		expect(summary.sample).toContain('/contributors');
		expect(summary.sample).not.toContain('50/822');
	});
});

describe('logCoverage', () => {
	const now = Date.parse('2026-10-10T12:00:00Z');
	const at = (iso) => ({ timestamp: iso });

	it('reports full coverage when the read stopped short of the limit', () => {
		const cov = logCoverage([at('2026-10-10T11:58:00Z')], { since: '6h', limit: 1000, now });
		expect(cov.truncated).toBe(false);
		expect(cov.coveredFraction).toBe(1);
	});

	it('flags a read that hit the limit and measures how far back it reached', () => {
		const entries = [at('2026-10-10T11:59:00Z'), at('2026-10-10T11:56:00Z')];
		const cov = logCoverage(entries, { since: '6h', limit: 2, now });
		expect(cov.truncated).toBe(true);
		expect(cov.coveredMs).toBe(4 * 60_000);
		expect(cov.coveredFraction).toBeCloseTo(4 / 360, 3);
		expect(cov.oldest).toBe('2026-10-10T11:56:00.000Z');
	});

	it('never claims more than the requested window', () => {
		const cov = logCoverage([at('2026-10-09T00:00:00Z')], { since: '1h', limit: 1, now });
		expect(cov.coveredMs).toBe(3_600_000);
	});
});

describe('gcp-triage readLogs', () => {
	// A failed log read (unauthenticated gcloud, missing config dir) used to
	// process.exit(1) before the deep probes reported, so one blind spot hid
	// every other check. It must surface as a finding and leave the sweep running.
	it('turns a gcloud failure into an investigate finding instead of exiting', async () => {
		const run = async () => ({ code: 1, stdout: '', stderr: 'ERROR: (gcloud.logging.read) Could not create directory [/home/x/.config/gcloud]: Permission denied.', timedOut: false });
		const res = await readLogs({ project: 'p', since: '1h', limit: 10 }, run);
		expect(res.entries).toEqual([]);
		expect(res.finding?.class).toBe('investigate');
		expect(res.finding?.signature).toBe('log-sweep-unavailable');
		expect(res.finding?.action).toMatch(/CLOUDSDK_CONFIG|gcloud auth/);
	});

	// `gcloud logging read` formats about 35 entries a second, so the deep
	// sweep's 10000-entry read could never finish inside its 180 s cap and every
	// deep run on a busy day reported "timed out" with no logs at all (seen
	// 2026-12-02: 3000 entries took 82 s through gcloud, 4.6 s through the REST
	// API). The read goes straight to entries:list with a gcloud access token.
	it('pages through the Logging REST API up to the limit instead of gcloud logging read', async () => {
		const calls = [];
		const run = async (argv) => {
			calls.push(argv.join(' '));
			return { code: 0, stdout: 'tok-123\n', stderr: '', timedOut: false };
		};
		const bodies = [];
		const pages = [
			{ entries: [{ timestamp: 'a' }, { timestamp: 'b' }], nextPageToken: 'n1' },
			{ entries: [{ timestamp: 'c' }, { timestamp: 'd' }], nextPageToken: 'n2' },
		];
		const fetchImpl = async (url, init) => {
			expect(url).toBe('https://logging.googleapis.com/v2/entries:list');
			expect(init.headers.authorization).toBe('Bearer tok-123');
			bodies.push(JSON.parse(init.body));
			return { ok: true, status: 200, json: async () => pages[bodies.length - 1] };
		};
		const now = Date.parse('2026-12-02T12:00:00Z');
		const res = await readLogs({ project: 'p', since: '1h', limit: 3 }, run, fetchImpl, now);
		expect(calls).toEqual(['gcloud auth print-access-token']);
		expect(res.finding).toBeNull();
		expect(res.entries.map((e) => e.timestamp)).toEqual(['a', 'b', 'c']);
		expect(bodies[0].resourceNames).toEqual(['projects/p']);
		expect(bodies[0].orderBy).toBe('timestamp desc');
		expect(bodies[0].filter).toContain('resource.type="cloud_run_revision"');
		expect(bodies[0].filter).toContain('severity>=WARNING');
		expect(bodies[0].filter).toContain('timestamp>="2026-12-02T11:00:00.000Z"');
		expect(bodies[0].pageSize).toBe(3);
		expect(bodies[1].pageToken).toBe('n1');
		expect(bodies[1].pageSize).toBe(1);
	});

	it('stops when the API has no further page', async () => {
		const run = async () => ({ code: 0, stdout: 'tok', stderr: '', timedOut: false });
		let n = 0;
		const fetchImpl = async () => { n++; return { ok: true, status: 200, json: async () => ({ entries: [{ timestamp: 't' }] }) }; };
		const res = await readLogs({ project: 'p', since: '1h', limit: 10 }, run, fetchImpl);
		expect(n).toBe(1);
		expect(res.entries).toEqual([{ timestamp: 't' }]);
	});

	it('turns a Logging API refusal into an investigate finding', async () => {
		const run = async () => ({ code: 0, stdout: 'tok', stderr: '', timedOut: false });
		const fetchImpl = async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'Permission denied on resource project p.' } }) });
		const res = await readLogs({ project: 'p', since: '1h', limit: 10 }, run, fetchImpl);
		expect(res.entries).toEqual([]);
		expect(res.finding?.signature).toBe('log-sweep-unavailable');
		expect(res.finding?.sample).toMatch(/403.*Permission denied/);
	});

	it('keeps the auth guidance when the access token cannot be minted', async () => {
		const run = async () => ({ code: 1, stdout: '', stderr: 'ERROR: Reauthentication failed. cannot prompt during non-interactive execution.', timedOut: false });
		const res = await readLogs({ project: 'p', since: '1h', limit: 10 }, run, async () => { throw new Error('must not fetch'); });
		expect(res.finding?.action).toMatch(/gcloud auth login/);
	});
});

// Structured JSON log lines serialize their keys in whatever order the logger
// built the object. The sperax facilitator logged one settle failure
// (permit2_deadline_expired) with its keys in six different orders on
// 2026-12-08, and each order became its own `investigate` group, so one fault
// read as six. The payload is serialized with sorted keys before grouping.
describe('buildFindings groups a JSON payload regardless of key order', () => {
	const entry = (payload) => ({
		resource: { labels: { service_name: 'sperax-x402-facilitator' } },
		timestamp: '2026-12-08T04:51:26Z',
		severity: 'ERROR',
		jsonPayload: payload,
	});
	it('folds reordered keys into one finding', () => {
		const findings = buildFindings([
			entry({ msg: 'settle', success: false, errorReason: 'permit2_deadline_expired', payer: '0xabcdef1234', amount: '10' }),
			entry({ payer: '0xabcdef9999', amount: '25', errorReason: 'permit2_deadline_expired', success: false, msg: 'settle' }),
			entry({ errorReason: 'permit2_deadline_expired', amount: '7', msg: 'settle', payer: '0x1234abcdef', success: false }),
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0].count).toBe(3);
	});
});

// Every deep sweep on 2026-12-08 reported model-hunyuan3d, model-hunyuan3d-21,
// model-text2motion and model-triposr as "latest revision is failing,
// investigate". All four are switched off (ingress internal under the
// essentials-only plan) and simply cannot start a GPU revision while the
// project's GPU quota is spoken for. Reading the investigate class every sweep
// trains the reader to skip the one fleet line that would name a real crash.
describe('fleetFindings', () => {
	const svc = (name, message, ingress = 'all') => ({
		metadata: { name, annotations: { 'run.googleapis.com/ingress': ingress } },
		status: { conditions: [{ type: 'Ready', status: message ? 'False' : 'True', message }] },
	});
	const GPU = 'Quota exceeded for total allowable count of GPUs per project per region.';

	it('reports nothing when every service is Ready', () => {
		expect(fleetFindings([svc('three-ws-api')])).toEqual([]);
	});

	it('does not ask anyone to investigate a switched-off service waiting on GPU quota', () => {
		const out = fleetFindings([svc('model-triposr', GPU, 'internal'), svc('model-text2motion', GPU, 'internal')]);
		expect(out).toHaveLength(1);
		expect(out[0].class).toBe('owner');
		expect(out[0].severity).toBe('WARNING');
		expect(out[0].services).toEqual(['model-triposr', 'model-text2motion']);
		expect(out[0].action).toMatch(/switched off/i);
	});

	it('treats a public service starved of GPU quota as a capacity action', () => {
		const out = fleetFindings([svc('model-hunyuan3d', GPU, 'all')]);
		expect(out[0].class).toBe('env-action');
		expect(out[0].action).toMatch(/npm run gpu/);
	});

	it('still asks for investigation of any other failing revision', () => {
		const out = fleetFindings([svc('model-triposr', GPU, 'internal'), svc('three-ws-api', 'Container failed to start.')]);
		const inv = out.find((f) => f.class === 'investigate');
		expect(inv.services).toEqual(['three-ws-api']);
		expect(inv.sample).toContain('Container failed to start');
	});
});

