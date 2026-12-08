#!/usr/bin/env node
/**
 * gcp-triage: automated production monitor for the Cloud Run fleet.
 *
 * One command that answers "is production healthy, and if not, what exactly
 * do I do about it": pulls /api/healthz (the platform's own subsystem
 * roll-up), sweeps WARNING+ logs across every Cloud Run service, fingerprints
 * repeated signatures, matches them against the known-signature runbook
 * (docs/ops/production-log-triage.md), and emits a classified action plan.
 *
 *   npm run triage:gcp                 # human report, last hour
 *   npm run triage:gcp -- --since 6h   # wider window
 *   npm run triage:gcp -- --json       # machine-readable, for agents
 *   npm run triage:gcp:deep            # EVERYTHING: logs + version, TLS,
 *                                      # fleet, pages, crons, DB, wallets
 *
 * --deep layers ten read-only probes on top of the log sweep, each wrapping
 * an existing standalone audit, so one command answers "what's wrong with
 * three.ws?" across the whole surface instead of only what happened to log.
 * --skip <id,id> drops individual probes (ids in DEEP_PROBE_IDS below).
 *
 * Exit codes: 0 = healthy or self-healing noise only; 1 = findings that need
 * action; 2 = usage error. Agents: run with --json, then follow the fix
 * playbook in .agents/skills/gcp-triage/SKILL.md.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { evaluateTlsPosture, probeTlsPosture } from './lib/tls-posture.mjs';
import { evaluateDnsPosture, probeDnsPosture } from './lib/dns-posture.mjs';
import { auditCapacity, recommend as recommendCapacity } from './gpu-capacity.mjs';

import './lib/gcloud-path.mjs';

const PROJECT = process.env.GCP_PROJECT || 'aerial-vehicle-466722-p5';
const HEALTHZ_URL = process.env.TRIAGE_HEALTHZ_URL || 'https://three.ws/api/healthz';
const RUNBOOK = 'docs/ops/production-log-triage.md';

// Classes, in escalation order. `owner` = only the owner can act (money,
// billing, security credential). `env-action` = fix is a pre-approved
// config-only `gcloud run services update` or quota lever. `investigate` =
// unknown signature, an agent should root-cause it. `self-healing` =
// documented graceful degradation, no action.
const CLASS_ORDER = { owner: 0, 'env-action': 1, investigate: 2, 'self-healing': 3 };

const KNOWN_SIGNATURES = [
	{
		id: 'ring-guard-violated',
		match: /\[ring-invariants\] SPEND PATH DISABLED/i,
		class: 'owner',
		action: `x402 ring guard env is half-configured; loop fails closed. Owner picks: pause (X402_AUTONOMOUS_ENABLED=false) or finish arming. ${RUNBOOK} §ring.`,
	},
	{
		id: 'world-unprotected',
		match: /world is UNPROTECTED|ADMIN_CODE is not set/i,
		class: 'owner',
		action: `world.three.ws serving without ADMIN_CODE: every visitor has build rights. Owner runs deploy/world/apply-hardening.sh. ${RUNBOOK} §world.`,
	},
	{
		id: 'r2-credential-rejected',
		match: /does not match the signature you provided|SignatureDoesNotMatch|InvalidAccessKeyId|object storage rejected/i,
		class: 'owner',
		action: `Object storage is rejecting our credential: 3D generation, uploads and agent registration all fail, and /cdn falls back to the rate-limited public bucket domain. NO code path routes around it. Owner re-sets S3_SECRET_ACCESS_KEY on three-ws-api (on R2 the secret is the token's SHA-256 digest, not the token value). ${RUNBOOK} §r2-credential.`,
	},
	{
		id: 'replicate-credit',
		match: /replicate billing\/credit failure|insufficient credit/i,
		class: 'owner',
		action: `Replicate out of credit; forge degrades to free NVIDIA NIM lane meanwhile. Owner adds credit at replicate.com/account/billing. ${RUNBOOK} §replicate.`,
	},
	{
		// 2026-10-15 deep sweep: a GPU/mesh worker (remesh-service first, any
		// worker that routes a caller-supplied URL through worker_security.py's
		// fetch_remote_bytes can hit it) logs this exact Python traceback when
		// the fetched model lives on R2's public .r2.dev domain during the same
		// Cloudflare outage the HTTP-level r2-downstream-5xx family already
		// tracks (row 36). Same root cause, different log shape: the worker
		// catches the exception cleanly (safe_error marks the task "failed" and
		// returns an opaque message) and only logs the traceback for operators,
		// so this is not a crash to fix in code.
		id: 'r2-downstream-5xx',
		match: /HTTPStatusError: Client error '403 Forbidden' for url 'https:\/\/pub-[^']*\.r2\.dev\//,
		class: 'owner',
		action: `Worker-side symptom of the same Cloudflare R2 outage the HTTP r2-downstream-5xx family tracks (production-100-OWNER-ACTIONS.md row 36): a caller-supplied model URL lives on R2's public .r2.dev domain, which is edge-blocked during the flap. The worker already handles this cleanly (task marked failed, opaque error to the caller); nothing to fix in code. Confirm with: curl -s https://three.ws/api/healthz | jq '.subsystems.subsystems[] | select(.name=="object_storage")'. ${RUNBOOK} §r2-downstream.`,
	},
	{
		// 2026-11-19: model-rig logged this traceback twice in 6h (16:21 and 20:47
		// UTC). The rerig request carried a raw https://pub-*.r2.dev/<key> URL for
		// an object that lives in the GCS fallback bucket (R2 credential rejected),
		// or on a public domain that no longer serves objects, so the worker's
		// fetch 404s. Fixed at 4513b59b2 (api/_providers/gcp.js rewrites bucket URLs
		// to /cdn/<key> before every worker call); production ran 559f73663, which
		// predates it. The worker catches the exception cleanly (task marked failed).
		id: 'worker-r2-public-404',
		match: /HTTPStatusError: Client error '404 Not Found' for url 'https:\/\/pub-[^']*\.r2\.dev\//,
		class: 'owner',
		action: `A GPU worker was handed a raw public-bucket (.r2.dev) URL that 404s because the object lives in the GCS fallback bucket while R2 rejects our credential. Fixed in code at 4513b59b2 (workerReadableUrl rewrites bucket URLs to /cdn/<key> in api/_providers/gcp.js); production needs that commit deployed, and the R2 credential restored (see r2-credential-rejected). If it recurs AFTER a deploy containing 4513b59b2, it is a regression: find the caller that bypasses the gcp.js provider. ${RUNBOOK} §worker-r2-public-404.`,
	},
	{
		id: 'db-storage-cap',
		match: /db at storage cap/i,
		class: 'env-action',
		action: `Neon over high-water; write crons preflight-skip until retention reclaims. Levers: DB_RETENTION_HIGH_WATER_MB, PUMP_INTEL_RETENTION_DAYS, or bigger Neon plan. ${RUNBOOK} §storage-cap.`,
	},
	{
		id: 'db-deadline',
		match: /\[x402-audit\] insert failed|db query exceeded \d+ms deadline/i,
		class: 'env-action',
		action: `Neon saturated; best-effort audit write timed out (telemetry only, never a payment). Capacity lever: Neon compute/pooler, or X402_AUDIT_WRITE_TIMEOUT_MS. ${RUNBOOK} §audit-insert.`,
	},
	{
		id: 'run-oom',
		match: /memory limit of \d+\s?MiB exceeded|Consider increasing the memory limit/i,
		class: 'env-action',
		action: 'Container OOM. Raise the service memory: gcloud run services update <service> --region us-central1 --memory <2x-current> (config-only, pre-approved).',
	},
	{
		// Scoped: Cloud Run never prints its "memory limit exceeded" line for
		// these GPU instances, so a bare SIGKILL is the only trace an OOM leaves.
		// It stays `investigate` because the code fix (heap trim, freed staged
		// weights, recycle-between-jobs) should have ended it; a recurrence is a
		// regression or a new leak, not noise.
		id: 'gpu-worker-sigkill',
		match: /Container terminated on signal 9/i,
		services: ['model-trellis'],
		class: 'investigate',
		action: `model-trellis was SIGKILLed, almost always an out-of-memory kill mid-job: its L4 instance is already at Cloud Run's 32 GiB ceiling, so --memory cannot be raised. Confirm with the revision's memory utilization (a step ratchet toward 0.9 before the kill; query in the runbook) and the job log stopping inside mesh postprocess. The in-flight job's record goes orphaned and expires within ~3 min so forge fails it over. A clean "recycling instance" restart is the designed alternative and is not this signature. ${RUNBOOK} §gpu-worker-sigkill.`,
	},
	{
		// 2026-11-15: 50 occurrences in 14 days on model-triposg, all on one
		// revision, each printed 1 to 3 seconds after uvicorn logs "Finished
		// server process" and glibc prints "malloc_consolidate(): unaligned
		// fastbin chunk detected". The server has already drained and exited, so
		// this is a native heap abort in interpreter teardown (torch/CUDA
		// extension destructors) of an instance Cloud Run was scaling in, not a
		// crash inside a job. Scoped so a SIGSEGV anywhere else stays loud.
		id: 'triposg-teardown-sigsegv',
		match: /Container terminated on signal 11/i,
		services: ['model-triposg'],
		class: 'self-healing',
		action: `model-triposg segfaulted during interpreter teardown after uvicorn finished its graceful shutdown (glibc "malloc_consolidate(): unaligned fastbin chunk detected"), on an instance being scaled in. No job is in flight at that point. Investigate only if the line is NOT preceded by "Finished server process" in the same instance's log, or if a job record is orphaned right after it. ${RUNBOOK} §triposg-teardown-sigsegv.`,
	},
	{
		id: 'run-no-instance',
		match: /no available instance|The request was aborted because there was no available instance/i,
		class: 'env-action',
		action: 'Cloud Run could not schedule an instance (max-instances or quota ceiling). Raise --max-instances or file the quota increase per docs/ops/gcp-credits-plan.md.',
	},
	{
		id: 'indexer-budget',
		match: /time-budget-exceeded/i,
		class: 'self-healing',
		action: `Indexer checkpointed mid-backfill and resumes next tick. Only act if it persists for many hours (slow RPC). ${RUNBOOK} §indexer.`,
	},
	{
		id: 'redis-degraded',
		match: /redis (SET|GET)? ?(failed|degraded)|circuit open(ed)?|memory fallback/i,
		class: 'self-healing',
		action: `Cache circuit breaker riding out an Upstash blip; reads keep serving. Optional: same-region cache store. ${RUNBOOK} §cache.`,
	},
	{
		// Service-scoped, so it sits ahead of the broad helius-backoff match
		// ("rate-limited") that would otherwise claim these lines first.
		id: 'ccv-ai-providers-unavailable',
		match: /AI provider \w+ unavailable|\[ai\] every provider unavailable|\[sentiment\] AI analysis unavailable/i,
		services: ['cryptocurrency-cv'],
		class: 'owner',
		action: `cryptocurrency.cv walked its whole AI chain and every provider refused: Groq's free tier spent its daily token budget, Gemini and Vertex answer "Lightning dunning decision is deny" (a billing hold on project aerial-vehicle-466722-p5, not an IAM or key problem), and the OpenRouter account behind OPENROUTER_FALLBACK_KEYS is out of credit. /api/sentiment degrades to a keyword reading and /api/narratives to its last good analysis, so this is noise until the owner restores one provider. ${RUNBOOK} §ccv-ai-providers-unavailable.`,
	},
	{
		// Service-scoped: Cloud Run writes this line for ANY response it cut
		// short, so on every other service it stays `investigate`.
		id: 'ccv-sse-stream-timeout',
		match: /Truncated response body\. Usually implies that the request timed out/i,
		services: ['cryptocurrency-cv'],
		class: 'self-healing',
		action: `cryptocurrency.cv's /api/news/stream is a Server-Sent Events feed that stays open until Cloud Run's 300 s request timeout closes it; Cloud Run then logs the cut body. Every sampled line on 2026-10-08 (12 of 12) traced to that route at 300.99-301.00 s, and EventSource clients reconnect on their own. Investigate only if a trace lands on a non-streaming route: gcloud logging read 'trace="<trace>" httpRequest:*' --freshness=24h. ${RUNBOOK} §ccv-sse-stream-timeout.`,
	},
	{
		// pumpfun-creator-rewards (its own repository) answers /api/fees from the
		// Solana cluster and DexScreener when pump.fun's Cloudflare bot challenge
		// blocks its APIs, and logs this one line each time it does.
		id: 'creator-rewards-onchain-fallback',
		match: /\[fees\] pump\.fun unavailable \(.*\); answering from the cluster/i,
		services: ['pumpfun-creator-rewards'],
		class: 'self-healing',
		action: `pump.fun's Cloudflare bot challenge (403 "Just a moment...") blocked its APIs, so pumpfun-creator-rewards answered from the cluster: unclaimed fees come from the creator vault, metadata from DexScreener, and claimed/total-earned show as unavailable. Same upstream family as pump-coin-lookup-upstream-502. Investigate only if /api/fees itself starts answering 5xx for mint queries. ${RUNBOOK} §creator-rewards-onchain-fallback.`,
	},
	{
		// crypto-data-aggregator (its own repository) fetches every RSS feed
		// through src/lib/rss-fetch.ts, which logs one line per failed feed and
		// serves that feed's last good items for up to six hours.
		id: 'cda-news-feed-unavailable',
		match: /\[news\] .+ unavailable: /i,
		services: ['crypto-data-aggregator'],
		class: 'self-healing',
		action: `One RSS feed failed or timed out and crypto-data-aggregator served its last good items instead. Investigate only if the same feed name repeats across sweeps for more than a day: the publisher may have retired the feed, and the fix is replacing its URL in src/lib/crypto-news.ts or src/lib/international-sources.ts. ${RUNBOOK} §cda-news-feed-unavailable.`,
	},
	{
		// clink-fun's source lives in its own repository (image
		// us-central1-docker.pkg.dev/aerial-vehicle-466722-p5/clink/web), not this
		// one; this entry only documents what the fleet-wide log sweep already
		// observes about it, scoped so it never masks the same line elsewhere.
		id: 'clink-mcp-stream-timeout',
		match: /Truncated response body\. Usually implies that the request timed out/i,
		services: ['clink-fun'],
		class: 'self-healing',
		action: `clink-fun serves an MCP streamable-HTTP endpoint at https://paired.exchange/mcp that stays open until Cloud Run's 300 s request timeout closes it; Cloud Run then logs the cut body. Every sampled trace on 2026-10-11 (4 of 4) was GET /mcp at 300.99-301.00 s, status 200, and MCP clients reconnect on their own. Investigate only if a trace lands on a non-streaming route: gcloud logging read 'trace="<trace>" httpRequest:*' --freshness=24h. ${RUNBOOK} §clink-mcp-stream-timeout.`,
	},
	{
		id: 'helius-backoff',
		match: /helius quota|rate.?limited|refresh deferred \(transient upstream\)/i,
		class: 'self-healing',
		action: `Helius 429; public-RPC fallback serving. Optional: raise Helius plan. ${RUNBOOK} §helius.`,
	},
	{
		id: 'forge-fallback',
		match: /paid .* lane unavailable|degrading .* to free|falling back/i,
		class: 'self-healing',
		action: `Forge lane failover fired; generation keeps succeeding on the next rung. Tied to Replicate credit if you want the paid lane back. ${RUNBOOK} §forge.`,
	},
	{
		id: 'hf-hub-rate-limited',
		match: /We had to rate limit your IP|429 Client Error: Too Many Requests for url: https:\/\/huggingface\.co|LocalEntryNotFoundError/i,
		class: 'env-action',
		action: `A model worker fetched weights from huggingface.co at startup and HF rate-limited the Cloud Run egress IP, so the container never listened and Cloud Run killed the revision (crash loop). Anonymous HF pulls are per-IP capped and Cloud Run IPs are shared — never depend on a live HF fetch at boot. Fix (config-only, pre-approved): stage the needed files into the HF cache layout under gs://three-ws-model-weights/hf-cache/hub/models--<org>--<repo>/{refs/main,snapshots/<sha>/...} (the weights bucket is already gcsfuse-mounted at /weights), then gcloud run services update <service> --region us-central1 --update-env-vars HF_HOME=/weights/hf-cache,HF_HUB_OFFLINE=1,HUGGING_FACE_HUB_TOKEN=<HF_TOKEN from .env>. Note the token env var: the pinned huggingface_hub reads the LEGACY name HUGGING_FACE_HUB_TOKEN, so setting HF_TOKEN alone changes nothing. 2026-07-28 case: model-triposr, facebook/dino-vitb16 config.json. ${RUNBOOK} §hf-hub-rate-limited.`,
	},
	{
		id: 'sns-unsupported-tld',
		match: /Domain has an unsupported TLD suffix|UnsupportedTld/i,
		class: 'investigate',
		action: `Our code handed a ".sol" or bare name to a high-level @bonfida/spl-name-service v4 API (resolve, createSubdomain, transferSubdomain, createRecord, registerDomain). Past the SDK's SOL_TLD_CUTOFF_SLOT, which mainnet is, those reject ".sol" outright, so EVERY .sol lookup on that path fails. This is a code bug, never noise: 2026-11-25 it broke pay-by-name, /api/sns, reverse lookups, subdomain claims and the ens_sns_resolve MCP tool. Route the name through snsRegistryName()/resolveSnsOwner() in src/solana/sns.js ("<x>.sol" -> "<x>.sns", the classic registry) and cover it with a test on tests/helpers/fake-sns-rpc.js. ${RUNBOOK} §sns-unsupported-tld.`,
	},
	{
		id: 'sns-name-not-found',
		match: /Invalid name account provided/i,
		class: 'self-healing',
		action: `x402 pay-by-name hit a .sol name with no on-chain account. resolveName() folds a not-registered SNSError into a clean 404 (an RPC failure answers 503 sns_unavailable instead); the ERROR line is @bonfida/spl-name-service leaking a sibling promise rejection from its multi-strategy lookup (the awaited path is caught, the orphan is not). No user impact. ${RUNBOOK} §sns-name-not-found.`,
	},
	{
		id: 'pump-launch-sim-rejected',
		match: /\[pump\/launch-agent\] send failed .*pre-broadcast simulation failed/i,
		class: 'self-healing',
		action: `The pump.fun launch handler simulates every transaction before broadcasting; this line is the simulation REFUSING a launch that would have failed on-chain (program custom errors: slippage moved, mint state raced, metadata rejected), which protects the user's fees. The caller gets a clean 502 and a retry succeeds (verify: a 201 from the same route usually follows within minutes). Investigate only if the same wallet repeats the failure many times or the 502 rate on /api/pump/launch-agent becomes a sustained group. ${RUNBOOK} §pump-launch-sim-rejected.`,
	},
	{
		id: 'colyseus-seat-expired',
		match: /Error: seat reservation expired\./i,
		class: 'self-healing',
		action: `Colyseus matchmaking issued a seat and the client never completed the WebSocket upgrade inside the reservation TTL (slow network, closed tab, backgrounded mobile browser). The server correctly refuses the stale ticket; the client's next join request gets a fresh seat. Steady low cadence is normal. Investigate only if it spikes alongside multiplayer connect complaints (then suspect LB/WebSocket latency, not Colyseus). ${RUNBOOK} §colyseus-seat-expired.`,
	},
	{
		// Scoped to the service: an identical signal line from any OTHER service
		// must stay `investigate` — this entry only explains the pinned SRH image.
		id: 'redis-proxy-srh-crash',
		match: /Uncaught signal: 10, pid=\d+, tid=\d+/i,
		services: ['three-ws-redis-proxy'],
		class: 'self-healing',
		action: `The pinned hiett/serverless-redis-http (SRH) image aborts sporadically (~3x/day observed) and Cloud Run restarts it; minScale 2 keeps a warm sibling serving and the API's cache circuit breaker + memory fallback ride out the blip (healthz cache stays ok). No user impact at the observed rate. Durable fix when the owner approves an image change: bump the SRH image tag on three-ws-redis-proxy. Investigate only if the crash rate climbs to many per hour or healthz cache degrades. ${RUNBOOK} §redis-proxy-srh-crash.`,
	},
	{
		// Deliberately narrow: only the SHORT window is self-healing. A 403 benched
		// for 30m is a credential failure and must stay `investigate` so a dead key
		// is never classified as noise.
		id: 'solana-rpc-policy-block',
		match: /\[solana-rpc\] \S+ 403 .* cooling \d+s/i,
		class: 'self-healing',
		action: `A keyless Solana RPC node refused ONE call shape (PublicNode answers 403 to getTokenAccountsByOwner filtered by programId) while serving every other method. The request fails over and the lane stays in service, cooling seconds rather than the 30m an auth failure earns. No action needed. If instead you see this host cooling 30m, that is a real key problem, not this signature. ${RUNBOOK} §solana-rpc-403.`,
	},
	{
		id: 'okx-bot-session-logged-out',
		match: /session_logged_out/i,
		services: ['okx-chat-bot'],
		class: 'owner',
		action: `The OKX marketplace chat bot's wallet session expired, so every XMTP client is offline and buyer chat for agent #2632 is NOT delivered. Nothing here is config-fixable and a redeploy will not help: OKX requires a human to complete an email OTP as claude@three.ws. The host already minted the login URL and holds the exact three commands, so do not go hunting for them: curl -s https://okx-chat-bot-<hash>-uc.a.run.app/readyz | jq .remedy (or read the ops alert, which carries the same lines). Renewing the session restores delivery within a minute; the host's next probe flips healthz okx_chat_bot back to ok on its own. Left unfixed, OKX's own chat test times out at 30 minutes and flags the listing offline. See workers/okx-chat-bot/README.md.`,
	},
	{
		id: 'okx-bot-provider-unauthorized',
		match: /ai_provider_unauthorized|"msg":"provider credential".*"code":"unauthorized"/i,
		services: ['okx-chat-bot'],
		class: 'owner',
		action: `The chat bot's AI credential is configured but the provider refuses it, so buyer chat for agent #2632 arrives and is never answered. This is NOT the same as a missing key and no redeploy fixes it: the two credentials this project holds have each failed this way (Vertex answers "Lightning dunning decision is deny", a GCP billing hold that reads like an IAM error; the openai-api-key secret is valid but its account answers billing_not_active). Read the exact three ways out off the host rather than guessing: curl -s $OKX_BOT_URL/readyz | jq .remedy. Preferred is Vertex, because it authenticates with the runtime service account and there is no key to mint or rotate. See workers/okx-chat-bot/README.md.`,
	},
	{
		id: 'okx-bot-daemon-restart',
		match: /"msg":"daemon exited"/i,
		services: ['okx-chat-bot'],
		class: 'self-healing',
		action: `The okx-a2a XMTP daemon child died and the supervisor is restarting it with capped backoff (workers/okx-chat-bot/supervisor.js). One or two of these around a revision change is normal. Investigate only if the restart count climbs continuously, which means the daemon is failing at startup rather than dying in service: read the forwarded "daemon" lines just before the exit for the real error, most often a corrupt restored state tree (delete the GCS snapshot object and re-login) or a missing AI-provider credential.`,
	},
	{
		id: 'sperax-facilitator-invalid-permit2-spender',
		match: /invalid_permit2_spender/i,
		services: ['sperax-x402-facilitator'],
		class: 'owner',
		action: `sperax-x402-facilitator is a third-party-operated Cloud Run service in this project (gcloud run services describe shows creator/lastModifier nich@sperax.io, image built outside three-ws-build@); its source is not in this repository, so this cannot be fixed at the root here. The WARNING means a caller presented a Permit2 spender address the facilitator does not recognize for the asset/network pair, i.e. a client-side integration mismatch rather than a crash, and the facilitator itself answers the caller with the verify-failed result (no retry needed on our side). If x402 settle volume through this facilitator drops, forward the sample payload to nich@sperax.io; otherwise no action.`,
	},
];

// Known signatures for request-log (5xx) groups. `test` sees the http group:
// { service, status, path, userAgent }. First match wins; unmatched 5xx stays
// `investigate`.
const KNOWN_HTTP_SIGNATURES = [
	{
		// MUST precede worker-coldstart-health-503: a quota-starved 503 also
		// arrives as 503 /health from the scheduler, but the instance never
		// started at all — that is allocation starvation, not a cold boot.
		id: 'gpu-quota-starved',
		test: (g) => g.status === 503 && /exceeded its quota limit/i.test(g.detail),
		class: 'env-action',
		action: `Cloud Run cannot allocate a GPU for this service: the shared L4 pool (NvidiaL4GpuAllocNoZonalRedundancyPerProjectRegion, granted 3 in BOTH us-central1 and us-east4) is fully pinned by warm min-instances IN THE STARVED SERVICE'S OWN REGION. Quota is per region, so check the region on the failing revision first, not us-central1 by reflex. Fix order: (1) find the idle holder in that region by measuring real job traffic per warm GPU service (POST /infer, not health pings) and confirm which env var on three-ws-api routes production there, then set the idle one to --min-instances=0 (config-only, pre-approved). Twice now the same service was the idle holder: 2026-07-26 model-hunyuan3d in us-central1, 2026-08-11 model-hunyuan3d in us-east4 (zero jobs in 7 days; its real lane is model-hunyuan3d-21-rtx on the RTX quota). (2) Check the pending raise: gcloud alpha quotas preferences list --project=aerial-vehicle-466722-p5 (l4-no-zonal-us-central1-8 preferred 16, l4-no-zonal-us-east4-8 preferred 8). Fleet map + lessons: docs/ops/gcp-credits-plan.md. ${RUNBOOK} §gpu-quota-starved.`,
	},
	{
		id: 'worker-coldstart-health-503',
		test: (g) => g.status === 503 && g.path === '/health' && /Google-Cloud-Scheduler/i.test(g.userAgent),
		class: 'self-healing',
		action: `A keep-warm scheduler probe hit a GPU/model worker while it was cold-booting (weights stream for 30-60s before the server reports ready); the very purpose of the probe is to absorb that cold start. Verify the service logged its "ready" line shortly after (npm run logs -- -s <service> --since 1h) and move on. Investigate only if the SAME service repeats this across multiple sweeps, which means it is crash-looping instead of booting. ${RUNBOOK} §worker-coldstart-health.`,
	},
	{
		id: 'x402-wallets-dry-5xx',
		// The ring calls its own paid routes under several user agents, not just
		// the autonomous/seed drivers: persona agents ride "threews-ring-agent/
		// <persona>" (api/_lib/x402/agents/persona-kit.js), plus the wallet
		// monitor and thumbnail regen pipelines. Matching only two of them left
		// the rest landing in `investigate` every sweep with the same root cause
		// (2026-07-28: /api/x402/club-cover from threews-ring-agent/agora-citizen).
		// Any "threews-*" agent is the platform paying itself — one signature.
		test: (g) => g.status >= 500 && (g.path.startsWith('/api/x402') || g.path === '/api/mcp')
			&& /^threews-/.test(g.userAgent),
		class: 'owner',
		action: `5xx on paid x402 routes from the platform's own agent traffic has THREE distinct causes that look identical here; diagnose from app logs before concluding anything (2026-07-28 incident: all three fired at once). (0) FIRST read healthz x402_settle metrics.cause: it reconciles these 5xx against the facilitator's reject_reason book, so fee_governor there means the wallet fee governor spent the daily SOL budget (fund the fee wallet or accept the pacing; not a rail fault), and sponsor_floor means the floor case in (1). Only cause "rail" needs the log archaeology below. (1) npm run logs -- -s three-ws-api --app --grep "fee_wallet_below_floor" --since 1h; hits mean the sponsor fee wallet is under X402_SPONSOR_SOL_FLOOR_LAMPORTS. Config/self-heal territory: run POST /api/cron/treasury-topup (its reclaimIdleAgentSol leg refunds the fee wallet from idle agent SOL), no owner money needed unless every reclaim source reports at_or_below_floor. (2) grep "data_unavailable" instead; those are paid endpoints refunding honestly (no charge) because no market data source could answer. Fixed for pump.fun mints 2026-07-28 (crypto-intel prices bonding-curve coins via the pump.fun feed); a recurrence means a data-source outage, not wallets. (3) grep "broadcast_failed"; the reason now carries the simulation-log tail. "insufficient funds" on the token transfer = the ring payer's USDC float dipped below per-tick volume; run POST /api/cron/economy-rebalance (Bearer CRON_SECRET) and expect results[].status "swapped". ONLY when rebalance skips with insufficient_sol_surplus AND treasury-topup's reclaim finds nothing is it genuinely dry; then the owner sends SOL (or USDC) to the economy master WwwuGbqHrwF5RG89KhUbmRWEvjnRH9k5kVM5p7T3WwW and treasury-topup distributes within minutes. Verify recovery: healthz x402_settle returns to ok and the 5xx storm stops. Alternative to funding: throttle the ring to funded runway (X402_RING_TICK_CONCURRENCY and cadence knobs). ${RUNBOOK} §x402-wallets-dry.`,
	},
	{
		id: 'coingecko-quota-exhausted-502',
		test: (g) => g.status === 502 && g.path.startsWith('/api/coin/'),
		class: 'env-action',
		action: `502 on a /api/coin/* route means every CoinGecko rung failed and no cached last-good existed. The usual cause is the DEMO KEY, not the upstream: the demo tier caps at 10,000 calls per MONTH, and once exhausted every request carrying COINGECKO_API_KEY gets 429 while the identical keyless request is still served (2026-07-28: /coin/detail, /tickers and /exchange all 502'd for hours on an exhausted key). Confirm in one call: curl -s -H "x-cg-demo-api-key: $KEY" https://api.coingecko.com/api/v3/key — error_code 10006 is the cap. geckoFetch now benches a rejected key for 15 min and retries keyless on its own, so a lingering 502 means the keyless tier is ALSO throttled (the Cloud Run egress IP is shared). Fix: gcloud run services update three-ws-api --region us-central1 --remove-env-vars COINGECKO_API_KEY (config-only, pre-approved) to stop paying the round trip, and tell the owner the key needs a paid tier or a monthly reset. ${RUNBOOK} §coingecko-quota-exhausted.`,
	},
	{
		id: 'pump-price-history-upstreams-502',
		test: (g) => g.service === 'three-ws-api' && g.status === 502 && g.path === '/api/pump/price-history',
		class: 'env-action',
		action: `Every candle rung failed for this mint and no last-good copy existed: Birdeye (keyed), GeckoTerminal (keyless, throttled on the shared Cloud Run egress) and pump.fun candles (pump.fun launches only). A coin with no market anywhere answers 404 no_market, not 502 (since 2026-10-08), so a 502 is a real upstream gap. Check Birdeye first: "Compute units usage limit exceeded" on /defi/ohlcv means the BIRDEYE_API_KEY plan has spent its compute units (observed 2026-10-08) and the chart is riding GeckoTerminal alone; the owner resets or upgrades the Birdeye plan. Investigate in code only if Birdeye is healthy and the route still 502s across sweeps. ${RUNBOOK} §pump-price-history-upstreams.`,
	},
	{
		id: 'r2-upload-unavailable',
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && g.path === '/api/forge-upload',
		class: 'owner',
		action: `The upload preflight intentionally returns 503 when object storage is unconfigured or rejects its credential. Confirm healthz object_storage; SignatureDoesNotMatch means the owner must rotate the R2 credential and add a new s3-secret-access-key Secret Manager version. No code or retry fixes a rejected signing secret. ${RUNBOOK} §r2-credential.`,
	},
	{
		id: 'pump-curve-rpc-unavailable',
		test: (g) => g.service === 'three-ws-api' && g.status === 502
			&& (g.path === '/api/pump/curve' || g.path === '/api/v1/pump/curve'),
		class: 'self-healing',
		action: `The read-only bonding-curve route exhausted its RPC/Jupiter fallback and returned an honest no-store upstream_error. Check healthz rpc_lanes: short cooling windows recover automatically. Investigate only if the same route persists across sweeps after at least one RPC lane is healthy; then inspect api/_lib/pump-curve-view.js rather than retrying a transaction. ${RUNBOOK} §solana-rpc.`,
	},
	{
		id: 'pump-trending-upstreams-502',
		// api/pump/trending.js already retries Birdeye then pump.fun's board
		// through a cross-instance cache with a 10-minute stale fallback
		// (api/_lib/pump-feed-fetch.js); a 502 means both upstreams failed AND
		// no stale board survived anywhere, a real but self-healing outage.
		test: (g) => g.service === 'three-ws-api' && g.status === 502
			&& (g.path === '/api/pump/trending' || g.path === '/api/v1/pump/trending'),
		class: 'self-healing',
		action: `Birdeye and the pump.fun board fallback both failed inside the 5s upstream timeout with no cached board (live or stale) to serve. Check healthz rpc_lanes and Birdeye's "Compute units usage limit exceeded" message (same cause as pump-price-history-upstreams-502); the 30s live cache and 10-minute stale window recover automatically once either upstream answers. Investigate only if the same route persists across multiple sweeps with both upstreams reporting healthy. ${RUNBOOK} §pump-trending-upstreams.`,
	},
	{
		id: 'pump-coin-lookup-upstream-502',
		// api/pump/[action].js handleCoin() hits pump.fun's /coins/<mint> and
		// falls back to the last-good cached copy (serveStaleCoin) on failure;
		// a 502 upstream_failed means pump.fun rejected the request AND no
		// last-good copy existed for that mint. Confirmed 2026-10-23: pump.fun
		// answered with its own Cloudflare "Just a moment..." challenge page
		// (403), not a real 404/500, for the sampled mint.
		test: (g) => g.service === 'three-ws-api' && g.status === 502 && g.path === '/api/pump/coin',
		class: 'self-healing',
		action: `pump.fun's own Cloudflare anti-bot challenge rejected the /coins/<mint> lookup (confirmed via app logs: a "Just a moment..." 403 challenge page, not a pump.fun-side 404/500) and no last-good cached copy existed for that specific mint to fall back to. Nothing in our code is broken: api/pump/[action].js's handleCoin() already retries and falls back to the cache when one exists. Investigate only if the same mint 502s across multiple sweeps after pump.fun's public site itself loads cleanly in a browser. ${RUNBOOK} §pump-coin-lookup-upstream.`,
	},
	{
		id: 'pump-bounties-upstream-challenge-502',
		// api/pump-bounties.js, api/pump-bounties/[id].js and
		// api/pump-bounties/stats.js proxy livestream-api.pump.fun through cacheWrapLastGood (30s fresh, 24h
		// last-good). A 502 pump_go_upstream means the live fetch was refused and
		// no last-good copy existed. Confirmed 2026-11-10: every pump.fun API host
		// answered a Cloudflare managed challenge (cf-mitigated: challenge) to
		// datacenter IPs, browser user-agent included.
		test: (g) => g.service === 'three-ws-api' && g.status === 502
			&& (g.path === '/api/pump-bounties' || g.path === '/api/pump-bounties/<uuid>' || g.path === '/api/pump-bounties/stats'),
		class: 'self-healing',
		action: `pump.fun's Cloudflare managed challenge refused the GO bounty fetch (app log: "[pump-bounties] ... pump.fun GO upstream 403") and the 24h last-good copy had expired or never existed for that key. Nothing in our code is broken and there is no server-side way past a managed challenge. Confirm with: curl -sI https://livestream-api.pump.fun/bounties/tasks?limit=5 | grep cf-mitigated. The board recovers on the first fetch Cloudflare lets through. ${RUNBOOK} §pump-bounties-upstream-challenge.`,
	},
	{
		id: 'liquidation-collector-offline-503',
		// api/coin/liquidations.js answers a designed 503 collector_offline when
		// LIQUIDATION_COLLECTOR_URL is unset or the collector does not answer. The
		// collector was switched off by the 2026-12-03 essentials-only cost plan.
		test: (g) => g.status === 503 && g.path === '/api/coin/liquidations',
		class: 'owner',
		action: `/api/coin/liquidations returns its designed 503 collector_offline: the liquidation-collector service was switched off by the 2026-12-03 essentials-only cost plan, so the liquidations feed is quiet on purpose. No fake data is served. Confirm with: curl -s https://three.ws/api/coin/liquidations. Restoring the feed is an owner decision: redeploy the collector, then gcloud run services update three-ws-api --region us-central1 --update-env-vars LIQUIDATION_COLLECTOR_URL=<url>. ${RUNBOOK} §liquidation-collector-offline.`,
	},
	{
		id: 'cc-unconfigured-503',
		// Every /api/community/* and /api/clash route wraps the same client and
		// answers the same designed 503 when CC_API_KEY is absent — match the
		// whole family, not just the worlds lobby.
		test: (g) => g.status === 503 && (g.path.startsWith('/api/community/') || g.path.startsWith('/api/clash')),
		class: 'owner',
		action: `/api/community/worlds returns its designed 503 cc_unconfigured: CC_API_KEY exists nowhere (Cloud Run env, .env, Secret Manager — swept 2026-07-26). The coin-worlds lobby stays empty until the owner provisions a CoinCommunities API key (api.coin-communities.xyz), then: gcloud run services update three-ws-api --region us-central1 --update-env-vars CC_API_KEY=<key>. Harmless noise until then. ${RUNBOOK} §cc-unconfigured.`,
	},
	{
		id: 'ccv-ai-providers-unavailable-503',
		// The AI routes on cryptocurrency.cv answer a designed 503 with
		// Retry-After when no provider can serve and nothing is cached.
		test: (g) =>
			g.service === 'cryptocurrency-cv' &&
			g.status === 503 &&
			/^\/api\/(v1\/)?(sentiment|narratives|summarize|digest|entities|factcheck|clickbait|ask|signals|relationships|ai\/|analytics\/influencers|onchain\/events)/.test(g.path),
		class: 'owner',
		action: `A cryptocurrency.cv AI route found every provider out (Groq daily token budget spent, Gemini and Vertex refused by the GCP billing hold "Lightning dunning decision is deny", OpenRouter out of credit) with no cached analysis to serve. Nothing in code is broken and no redeploy fixes it: the owner restores ONE provider (clear the billing hold on aerial-vehicle-466722-p5, top up OpenRouter, or move GROQ_API_KEY to a paid tier) and the routes recover on the next request. Confirm with: curl -s https://cryptocurrency.cv/api/narratives. ${RUNBOOK} §ccv-ai-providers-unavailable.`,
	},
	{
		id: 'holders-rpc-exhausted-503',
		// composeTokenHolders() returns upstream_down, and the handler answers 503,
		// only when the mint read and every holder path (Helius, then keyless
		// getTokenLargestAccounts) failed AND no last-good copy was cached for this
		// mint+limit yet, overwhelmingly a brand-new/rarely-queried mint hit while
		// every RPC lane is exhausted (healthz rpc_lanes), not a code fault.
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && g.path === '/api/crypto/holders',
		class: 'self-healing',
		action: `The free holder-distribution route exhausted Helius and the keyless RPC fallback for a mint with no cached last-good report, so it answered an honest 503 upstream_unavailable rather than a guess. Check healthz rpc_lanes/helius: this fires in bursts while every paid Solana RPC lane is cooling down (see ${RUNBOOK} "Every paid Solana RPC lane exhausted at once"). Investigate only if it persists after rpc_lanes reads ok. ${RUNBOOK} §solana-rpc.`,
	},
	{
		// 2026-10-15 deep sweep: api/crypto/bonding.js's own handler comment is
		// explicit ("Never 500: answer 503 + Retry-After so the agent backs off
		// and retries, per the free-API contract") for the identical
		// getBondingStatus() upstream_down case the holders route above already
		// tracks; a single hit with zero matching app-level error log lines is
		// one pump.fun feed hiccup honestly reported, not a crash.
		id: 'bonding-upstream-unavailable-503',
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && g.path === '/api/crypto/bonding',
		class: 'self-healing',
		action: `The free bonding-curve status route found the pump.fun feed temporarily unreachable and answered its designed 503 upstream_unavailable + Retry-After rather than a stale guess (api/crypto/bonding.js, api/_lib/pump-bonding.js). Investigate only if it persists for the same mint after the pump.fun public frontend itself is reachable again. ${RUNBOOK} §solana-rpc.`,
	},
	{
		// 2026-11-19: 18 hits from one paper-trading client (memedesk-paper-sim) with
		// zero matching app log lines. api/crypto/due-diligence.js answers its designed
		// 503 upstream_unavailable + Retry-After when getTokenDueDiligence() cannot
		// read the chain at all, which is exactly what happens while every paid Solana
		// RPC lane is exhausted (healthz rpc_lanes), same family as holders and bonding.
		id: 'due-diligence-rpc-exhausted-503',
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && g.path === '/api/crypto/due-diligence',
		class: 'self-healing',
		action: `The free token due-diligence route could not read chain data (mint, holders, authorities) and answered its designed 503 upstream_unavailable + Retry-After instead of a partial report. Check healthz rpc_lanes: this fires in bursts while every paid Solana RPC lane is cooling down (see ${RUNBOOK} "Every paid Solana RPC lane exhausted at once"). Investigate only if it persists after rpc_lanes reads ok. ${RUNBOOK} §due-diligence-503.`,
	},
	{
		id: 'sdp-unconfigured-503',
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && (g.path === '/api/sdp' || g.path.startsWith('/api/sdp/')),
		class: 'owner',
		action: `The Solana Developer Platform proxy fails closed with 503 not_configured because SDP_API_KEY is not set on three-ws-api. Admin-only surface, nothing user-facing breaks. Owner provisions the key, then: gcloud run services update three-ws-api --region us-central1 --update-env-vars SDP_API_KEY=<key>. ${RUNBOOK} §sdp-unconfigured.`,
	},
	{
		id: 'cad-unconfigured-503',
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && g.path === '/api/cad',
		class: 'owner',
		action: `CAD Forge answers its designed 503 cad_unavailable: GCP_CAD_FORGE_URL (plus CAD_FORGE_KEY or GCP_RECONSTRUCTION_KEY) is not set on three-ws-api, or database/object storage is unconfigured (cadStoreEnabled), so the part builder is off. The /cad page shows the unavailable state. Deploy workers/cad-forge, then set the env with --update-env-vars. ${RUNBOOK} §cad-unconfigured.`,
	},
	{
		id: 'watsonx-unconfigured-503',
		test: (g) => g.status === 503 && (g.path === '/api/galaxy' || g.path.startsWith('/api/galaxy/')),
		class: 'owner',
		action: `/api/galaxy returns its designed 503 watsonx_unavailable: the Agent Galaxy positions stars with IBM Granite embeddings on watsonx.ai, and WATSONX_API_KEY / WATSONX_PROJECT_ID exist nowhere (Cloud Run env, .env, Secret Manager — swept 2026-07-29). The /galaxy page already renders a designed "IBM Granite isn't connected" state, so there is no broken user path and nothing to fix in code. Owner provisions watsonx credentials at cloud.ibm.com, then: gcloud run services update three-ws-api --region us-central1 --update-env-vars WATSONX_API_KEY=<key>,WATSONX_PROJECT_ID=<id>. Harmless noise until then. ${RUNBOOK} §watsonx-unconfigured.`,
	},
	{
		id: 'r2-downstream-5xx',
		// Every one of these routes reads or writes through api/_lib/r2.js, or
		// (print/quote, 3d/inspect) fetches a caller-supplied model URL that is
		// overwhelmingly an R2 .r2.dev link in practice (forge/gpt-forge persist
		// the generated GLB there). A single Cloudflare R2 flap (healthz
		// object_storage down/degraded, tracked in production-100-OWNER-
		// ACTIONS.md row 36) fans out into 5xx on all of them at once; match the
		// whole family instead of re-diagnosing each route from scratch every
		// sweep (2026-10-11 triage-lane sweep: forge, gpt-forge, cdn/forge/*.glb,
		// avatars/*/glb, avatars/upload, api/glb, api/3d/inspect,
		// api/print/quote, cdn/objects/library/manifest.json all fired together
		// with zero matching app-level error log lines, i.e. each is a
		// handler-returned 5xx, not a crash). ANY /cdn/<key> path (not just
		// /cdn/forge/* and the one objects/library manifest listed above) maps
		// through vercel.json's single `/cdn/(.+)` -> api/cdn-object.js catch-all,
		// which always reads R2 (api/cdn-object.js's own header comment): widen
		// the match to the whole /cdn/ namespace instead of enumerating every
		// subpath one at a time (2026-10-12: /cdn/avatars/mixamo/glb/*.glb hit
		// the same R2 flap and was missing from the list). Also 2026-10-12
		// triage-lane sweep: /api/render/animate, /api/render/glb,
		// /api/render/avatar-clip and GET /api/animations/clips/<id> each fetch
		// an avatar's own model_url (a pub-*.r2.dev URL) through fetchModel /
		// getObjectBuffer rather than api/_lib/r2.js, but it is the identical
		// Cloudflare R2 flap: curl of one failing avatar's pub-*.r2.dev model_url
		// reproduced the exact 403 healthz already reports for object_storage.
		// 2026-10-25 deep sweep: /api/avatar/render (api/_lib/avatar-render.js's
		// renderAvatarImage) and /api/avatar/capabilities
		// (api/_lib/avatar-capabilities.js's inspectGlbCapabilities) fetch the
		// same avatar.model_url the same way and were missing from this list,
		// so both fell through to `investigate` every sweep during the flap.
		test: (g) => g.service === 'three-ws-api' && g.status >= 500 && (
			g.path === '/api/forge' || g.path === '/api/gpt-forge' ||
			g.path === '/api/glb' || g.path === '/api/avatars/upload' ||
			g.path === '/api/3d/inspect' || g.path === '/api/print/quote' ||
			g.path === '/api/render/animate' || g.path === '/api/render/glb' ||
			g.path === '/api/render/avatar-clip' ||
			g.path === '/api/avatar/render' || g.path === '/api/avatar/capabilities' ||
			/^\/cdn\//.test(g.path) || /^\/api\/avatars\/[^/]+\/glb$/.test(g.path) ||
			/^\/api\/animations\/clips\/[^/]+$/.test(g.path)
		),
		class: 'owner',
		action: `Check healthz object_storage first (curl -s https://three.ws/api/healthz | jq '.subsystems.subsystems[] | select(.name=="object_storage")'): "down" or "degraded" means this is the known Cloudflare R2 flap, not a new bug (production-100-OWNER-ACTIONS.md row 36 tracks the owner-side Cloudflare dashboard check). If object_storage reads ok, read the specific route's handler instead; api/forge.js, api/gpt-forge.js, api/objects/library.js and api/avatars/[id].js import from api/_lib/r2.js directly, while api/print/quote.js, api/3d/inspect.js, api/render/animate.js, api/render/glb.js, api/render/avatar-clip.js, api/animations/[id].js, api/avatar/render.js and api/avatar/capabilities.js fetch a caller- or avatar-supplied URL directly (502 render_failed / fetch_failed) that happens to be R2-hosted in the sample traffic, so confirm the sample URL's host before blaming R2 on those. ${RUNBOOK} §r2-downstream.`,
	},
	{
		id: 'pulse-not-deployed-503',
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && g.path === '/api/trenches',
		class: 'owner',
		action: `/api/trenches is a read-only proxy to the services/pulse market-intelligence service over PULSE_URL. That service has never been deployed (gcloud run services list has no "pulse" entry, PULSE_URL is unset), so every request answers the designed 503 pulse_offline "Pulse is not configured on this deployment". Nothing to fix in code; the deploy is owner-gated (new Cloud Run service, Cloud SQL DATABASE_URL, dedicated SOLANA_WS_URLS) and documented end to end in docs/trenches.md's "Deploy (owner-gated)" section. ${RUNBOOK} §pulse-not-deployed.`,
	},
	{
		id: 'wallet-rollup-503',
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && g.path === '/api/health',
		class: 'owner',
		action: `/api/health rolls up database, rpc, worker and wallet probes and answers 503 on the worst one (api/_lib/health-probes.js). Read the body (curl -s https://three.ws/api/health) to see which probe is "down": if it is "wallet" with three_token_rail down, that is THREE_TREASURY_WALLET or THREE_QUOTE_SECRET unset on the service (production-100-OWNER-ACTIONS.md row 23). Holder rewards and buybacks are closed products, so no rewards wallet is needed. If it is "rpc", that is the paid Solana RPC lane exhaustion (row 24). Nothing to fix in code unless a probe other than wallet/rpc is the one reporting down. ${RUNBOOK} §wallet-rollup.`,
	},
	{
		id: 'three-ws-ai-providers-unavailable-5xx',
		// Mirrors ccv-ai-providers-unavailable-503 for three-ws-api's own AI
		// routes: same two owner-gated causes (the GCP billing hold on
		// aerial-vehicle-466722-p5 blocking Vertex Gemini/Imagen, row 20; the
		// dead OpenAI key, row 6) feed the provider chain behind /api/vision
		// and /api/tts/synthesize. /api/v1/ai/text-to-3d pins the NVIDIA NVCF
		// TRELLIS rung of that same chain (2026-10-15 deep sweep: 3 lane_error
		// 502s, no app-level crash log, matching the known free-tier NVCF
		// capacity flakiness).
		test: (g) => g.service === 'three-ws-api' && g.status >= 500 &&
			(g.path === '/api/vision' || g.path === '/api/tts/synthesize' || g.path === '/api/v1/ai/text-to-3d'),
		class: 'owner',
		action: `/api/vision, /api/tts/synthesize and /api/v1/ai/text-to-3d each walk a provider chain (NVIDIA, then Vertex Gemini, then OpenAI) and answer an honest 502/503 when every rung fails. The GCP billing hold "Lightning dunning decision is deny" on aerial-vehicle-466722-p5 blocks the Vertex/Gemini rung (production-100-OWNER-ACTIONS.md row 20) and the OpenAI key is dead (row 6); together that leaves only the NVIDIA rung, which the forge_generation health sensor shows intermittently failing on free-tier NVCF capacity. Nothing to fix in code: restoring either billing-held provider clears this family, same as the identical cryptocurrency-cv pattern (ccv-ai-providers-unavailable-503). ${RUNBOOK} §three-ws-ai-providers-unavailable.`,
	},
	{
		id: 'chat-fallback-chain-exhausted-503',
		// 2026-10-24 triage-lane sweep: 21 /api/chat 503s in 6h. Traced one
		// occurrence end to end via npm run logs: groq 429 -> every openrouter
		// sibling 429 -> nvidia 404 "Function ... Not found for account" -> the
		// vertex-gemini anchor (api/chat.js's deliberately-unevictable last rung,
		// see buildFallbackChain) 403 "Lightning dunning decision is deny" on
		// aerial-vehicle-466722-p5, same billing hold as
		// three-ws-ai-providers-unavailable-5xx (row 20). Once the anchor itself
		// is billing-blocked there is nothing left to fail over to, so chat.js's
		// final branch (api/chat.js ~line 936) correctly answers 503 rate_limited
		// instead of a fake reply. The nvidia 404 is a separate, narrower signal
		// (that NVAPI key's account lost access to the configured NIM function,
		// not a stale id in this repo: the model string is unchanged and groq's
		// prior 429 already proves free-tier demand is the bottleneck); it is
		// owner-side NVIDIA account state, not fixable by editing code here.
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && g.path === '/api/chat',
		class: 'owner',
		action: `/api/chat's failover chain (groq -> openrouter siblings -> nvidia -> vertex-gemini anchor) answers 503 rate_limited only once every rung including the vertex-gemini anchor has failed. The anchor is the credits-funded lane with no free-tier cap, deliberately exempt from the fallback cooldown/cap specifically so chat should not 503 while it is healthy; a 503 here means the anchor itself is down, which the GCP billing hold "Lightning dunning decision is deny" on aerial-vehicle-466722-p5 explains (production-100-OWNER-ACTIONS.md row 20, same cause as three-ws-ai-providers-unavailable-5xx). Separately check whether nvidia is answering 404 "Function ... Not found for account" in the same window (npm run logs -- -s three-ws-api --app --since 6h --grep "Not found for account"): that is the configured NVIDIA_API_KEY's account losing access to its NIM function and needs the owner to check the build.nvidia.com console, not a code fix. Nothing to fix in code unless a NEW rung (not groq/openrouter/nvidia/vertex-gemini) is the one failing. ${RUNBOOK} §chat-fallback-chain-exhausted.`,
	},
	{
		id: 'forge-image-ladder-exhausted-502',
		// 2026-10-12 triage-lane sweep: /api/3d/generate self-calls /api/forge,
		// whose reference-image step (api/_lib/forge-reference-image.js) tries
		// Vertex, then falls through to the text-to-image.js ladder (NIM FLUX,
		// HF fal-ai, HF nscale, keyless Pollinations, Replicate). Root-caused one
		// occurrence end to end: Vertex 403 (the GCP billing dunning hold, row
		// 20), NIM FLUX content-filtered on that prompt, HF fal-ai and HF nscale
		// both 402 "no remaining credits" (production-100-OWNER-ACTIONS.md: fold
		// into row 6 or add a dedicated row; the LLM lanes' HF_TOKEN credit is a
		// separate pool from this image lane's). Before the 2026-10-12 fix
		// (commit "stop the Vertex billing hold and HF credit exhaustion from
		// re-paying their own timeout on every image request"), none of those
		// three dead lanes had a circuit breaker, so EVERY request re-paid their
		// full timeouts before ever reaching Pollinations, often blowing the
		// shared ladder budget before Pollinations ran at all and surfacing a 502
		// instead of a served image. That amplification is fixed: a 401/402/403
		// now parks the lane for AUTH_COOLDOWN_SECONDS (5 min), so a request
		// should reach Pollinations fast. A 502 after the fix means Pollinations
		// itself failed (its own free-tier throttle) or NIM was also down with no
		// fallback left, which would be rare, not the storm this was. Nothing
		// further to fix in code unless Pollinations itself is now the one
		// failing; that is a new, different signature.
		test: (g) => g.service === 'three-ws-api' && g.status >= 500 && g.path === '/api/3d/generate',
		class: 'owner',
		action: `/api/3d/generate's provider chain (Vertex → NIM FLUX → HF fal-ai → HF nscale → Pollinations → Replicate) answers 502 generation_failed when every rung fails. Check which rung: curl -s https://three.ws/api/healthz | jq '.subsystems.subsystems[] | select(.name=="ai_providers" or .name=="object_storage")', and grep the app logs for "falling back"/"falling through" in the same window (npm run logs -- -s three-ws-api --app --since 1h --grep "falling back"). Vertex billing (row 20) and HF image-provider credits are owner-gated funding; nothing to fix in code unless a NEW rung (not Vertex/NIM/HF/Pollinations) is the one failing, or Pollinations itself is down with no paid Replicate token configured as a backstop. ${RUNBOOK} §forge-image-ladder-exhausted.`,
	},
	{
		id: 'agent-networth-rpc-unavailable-503',
		// api/agents/solana-wallet.js's handleNetWorth explicitly documents this:
		// "every RPC path is down right now ... Return 503 + Retry-After (not
		// 502)" when getBalances' hold-last-state fallback has no snapshot to
		// serve yet. Same root cause as holders-rpc-exhausted-503, different route.
		test: (g) => g.service === 'three-ws-api' && g.status === 503 && /^\/api\/agents\/<uuid>\/solana\/networth$/.test(g.path),
		class: 'self-healing',
		action: `The agent net-worth "look" endpoint exhausted every Solana RPC path for a wallet it has never read successfully, so it answered a designed 503 rpc_unavailable with Retry-After rather than a fake baseline (api/agents/solana-wallet.js handleNetWorth, comment above the catch block). Check healthz rpc_lanes/helius: fires in the same bursts as holders-rpc-exhausted-503 while every paid Solana RPC lane cools down (production-100-OWNER-ACTIONS.md row 24). Investigate only if it persists after rpc_lanes reads ok. ${RUNBOOK} §solana-rpc.`,
	},
	{
		id: 'kol-trades-upstream-502',
		// api/kol/trades.js answers err.status || 502 with Retry-After: 15 only after
		// fetchKolTrades() failed AND no last-good copy existed for the mint.
		test: (g) => g.service === 'three-ws-api' && g.status === 502 && g.path === '/api/kol/trades',
		class: 'self-healing',
		action: `The KOL trades route could not reach its Solana data lanes and had no cached last-good for this mint, so it answered a designed retryable 502 with Retry-After. Check healthz rpc_lanes: fires in the same bursts as holders-rpc-exhausted-503. Investigate only if it persists after rpc_lanes reads ok. ${RUNBOOK} §solana-rpc.`,
	},
	{
		id: 'sentiment-pulse-pumpfun-502',
		// api/social/sentiment-pulse.js: "A pump.fun outage with no caller-supplied
		// texts answers 502" by design (upstream_unavailable).
		test: (g) => g.service === 'three-ws-api' && g.status === 502 && g.path === '/api/social/sentiment-pulse',
		class: 'self-healing',
		action: `pump.fun was unreachable and the caller supplied no texts, so the sentiment pulse answered its designed 502 upstream_unavailable. Recovers when pump.fun answers. Investigate only if it persists across several sweeps. ${RUNBOOK} §pump-trending-upstreams.`,
	},
	{
		id: 'redis-proxy-upstash-timeout',
		// 2026-10-23: a 22:33Z burst of 5xx on three-ws-redis-proxy (GenServer.call
		// time out toward Upstash, SET rpccool:v1) while every RPC lane was cooling;
		// callers fall back to Postgres/in-memory (healthz cache.metrics.totalSetFailures).
		test: (g) => g.service === 'three-ws-redis-proxy' && g.status >= 500,
		class: 'self-healing',
		action: `The Redis proxy timed out talking to Upstash (GenServer.call time out); the API's cache and rate limiter fall back to Postgres/in-memory and healthz cache stays ok. Investigate only if it persists beyond a burst: npm run logs -- -s three-ws-redis-proxy --errors --app --since 6h. ${RUNBOOK} §redis-proxy.`,
	},
	{
		id: 'ccv-whales-500',
		test: (g) => g.service === 'cryptocurrency-cv' && g.status >= 500 && g.path === '/api/whales',
		class: 'owner',
		action: `cryptocurrency-cv's source lives in its own repository (nirholas/cryptocurrency.cv), not this one, so a crash here cannot be fixed from this checkout. Root-cause with npm run logs -- -s cryptocurrency-cv --errors --app --since 6h and, if the cause matches the already-tracked AI-provider billing hold (${RUNBOOK} §ccv-ai-providers-unavailable), no further action; otherwise file it against the cryptocurrency.cv repo. ${RUNBOOK} §cryptocurrency-cv-separate-repo.`,
	},
	{
		// pumpfun-creator-rewards (its own repository) answers a username or
		// social-handle lookup with a one-line 503 + Retry-After: 30 while
		// pump.fun's Cloudflare challenge is up, because only mint and wallet
		// lookups have an on-chain fallback. Only the designed 503 matches; a
		// 502 or 500 on the same routes is a real fault and stays loud.
		id: 'creator-rewards-username-blocked-503',
		test: (g) => g.service === 'pumpfun-creator-rewards' && g.status === 503
			&& (g.path === '/api/fees' || g.path === '/api/earnings'),
		class: 'self-healing',
		action: `A username or social-handle lookup hit pump.fun's Cloudflare bot challenge and has no on-chain fallback, so pumpfun-creator-rewards answered its designed retryable 503 (Retry-After: 30). Mint and wallet lookups keep working from the cluster. Investigate only if a mint or wallet query 503s, or if the 503s outlast the challenge (curl -sI https://frontend-api-v3.pump.fun/users/x | grep cf-mitigated). Malformed q values such as a pasted docs placeholder answer 400 since commit 5a784dc of that repo. ${RUNBOOK} §creator-rewards-onchain-fallback.`,
	},
];

const DEEP_PROBE_IDS = [
	'version', 'tls', 'dns', 'fleet', 'pages', 'cron-drift', 'cron-liveness',
	'db-migrations', 'service-wallets', 'custodial-keys',
];

function parseArgs(argv) {
	const opts = { since: '1h', json: false, limit: null, project: PROJECT, deep: false, skip: [] };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => argv[++i];
		switch (a) {
			case '--since': opts.since = next(); break;
			case '--json': opts.json = true; break;
			case '--deep': opts.deep = true; break;
			case '--skip': opts.skip = String(next() || '').split(',').map((s) => s.trim()).filter(Boolean); break;
			case '-n': case '--limit': opts.limit = Number(next()); break;
			case '--project': opts.project = next(); break;
			case '-h': case '--help':
				console.log('Usage: node scripts/gcp-triage.mjs [--since 1h] [--json] [--deep] [--skip id,id] [--limit 1000 (10000 with --deep)] [--project <id>]');
				console.log(`Deep probe ids: ${DEEP_PROBE_IDS.join(', ')}`);
				process.exit(0);
				break;
			default:
				console.error(`Unknown option: ${a}`);
				process.exit(2);
		}
	}
	if (!/^\d+[smhdw]$/.test(opts.since)) {
		console.error(`--since must look like 30m, 2h, 1d (got "${opts.since}")`);
		process.exit(2);
	}
	// A deep sweep answers "is anything wrong?" over its whole window, so it reads
	// far more entries; the fast pulse check keeps the cheap 1000.
	if (opts.limit == null) opts.limit = opts.deep ? DEEP_LOG_LIMIT : FAST_LOG_LIMIT;
	const badSkips = opts.skip.filter((s) => !DEEP_PROBE_IDS.includes(s));
	if (badSkips.length) {
		console.error(`Unknown --skip probe id(s): ${badSkips.join(', ')} (valid: ${DEEP_PROBE_IDS.join(', ')})`);
		process.exit(2);
	}
	return opts;
}

async function fetchHealthz() {
	try {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 15000);
		const res = await fetch(HEALTHZ_URL, { signal: controller.signal });
		clearTimeout(timer);
		if (!res.ok) return { reachable: false, error: `HTTP ${res.status}` };
		const body = await res.json();
		return {
			reachable: true,
			status: body.subsystems?.status || body.status,
			degraded: body.subsystems?.degraded || [],
			subsystems: (body.subsystems?.subsystems || []).map((s) => ({
				name: s.name, status: s.status, detail: s.detail,
			})),
			ring: body.x402?.ring || null,
		};
	} catch (err) {
		return { reachable: false, error: err?.message || String(err) };
	}
}

const FAST_LOG_LIMIT = 1000;
const DEEP_LOG_LIMIT = 10000;
const SINCE_UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

// gcloud returns entries newest first and stops at --limit, so a noisy fleet can
// fill the limit in minutes and every count below silently describes a fraction
// of the requested window. Report how much of the window the read really covered.
export function logCoverage(entries, { since, limit, now = Date.now() }) {
	const windowMs = Number(since.slice(0, -1)) * SINCE_UNIT_MS[since.slice(-1)];
	const truncated = entries.length >= limit;
	let oldestMs = null;
	for (const e of entries) {
		const t = Date.parse(e.timestamp || '');
		if (Number.isFinite(t) && (oldestMs == null || t < oldestMs)) oldestMs = t;
	}
	const coveredMs = truncated && oldestMs != null ? Math.min(windowMs, now - oldestMs) : windowMs;
	return {
		truncated,
		windowMs,
		coveredMs,
		coveredFraction: windowMs ? Math.round((coveredMs / windowMs) * 1000) / 1000 : 1,
		oldest: oldestMs == null ? null : new Date(oldestMs).toISOString(),
	};
}

function formatSpan(ms) {
	if (ms >= 3_600_000) return `${Math.round(ms / 360_000) / 10}h`;
	if (ms >= 60_000) return `${Math.round(ms / 60_000)}m`;
	return `${Math.round(ms / 1000)}s`;
}

const LOGGING_ENTRIES_URL = 'https://logging.googleapis.com/v2/entries:list';
const LOG_PAGE_SIZE = 1000;

// Reads straight from the Logging REST API with a gcloud-minted token.
// `gcloud logging read` formats about 35 entries a second, so the deep sweep's
// 10000-entry read could never finish inside a sane cap (2026-12-02: 3000
// entries took 82 s through gcloud and 4.6 s through entries:list). Fully
// asynchronous, so the deep probes keep running alongside it.
export async function readLogs(opts, run = runCommand, fetchImpl = fetch, now = Date.now()) {
	const windowMs = Number(opts.since.slice(0, -1)) * SINCE_UNIT_MS[opts.since.slice(-1)];
	const filter = `resource.type="cloud_run_revision" severity>=WARNING timestamp>="${new Date(now - windowMs).toISOString()}"`;
	let why = null;
	const tok = await run(['gcloud', 'auth', 'print-access-token'], { timeoutMs: 60000 });
	const token = tok.code === 0 ? (tok.stdout || '').trim() : '';
	if (!token) {
		why = (tok.stderr || '').trim() || (tok.timedOut ? 'timed out minting an access token' : 'gcloud returned no access token');
	} else {
		const entries = [];
		let pageToken = '';
		try {
			while (entries.length < opts.limit) {
				const body = {
					resourceNames: [`projects/${opts.project}`],
					filter,
					orderBy: 'timestamp desc',
					pageSize: Math.min(LOG_PAGE_SIZE, opts.limit - entries.length),
				};
				if (pageToken) body.pageToken = pageToken;
				const resp = await fetchImpl(LOGGING_ENTRIES_URL, {
					method: 'POST',
					headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
					body: JSON.stringify(body),
					signal: AbortSignal.timeout(60000),
				});
				const data = await resp.json().catch(() => ({}));
				if (!resp.ok) {
					why = `Logging API ${resp.status}: ${data?.error?.message || 'no error body'}`;
					break;
				}
				const page = Array.isArray(data.entries) ? data.entries : [];
				entries.push(...page.slice(0, opts.limit - entries.length));
				pageToken = data.nextPageToken || '';
				if (!pageToken) break;
			}
		} catch (err) {
			why = `Logging API request failed: ${err?.name === 'TimeoutError' ? 'timed out' : err?.message || err}`;
		}
		if (!why) return { entries, finding: null };
	}
	// A failed read is a blind spot, not a reason to abandon the sweep: the
	// healthz roll-up and the deep probes still report, and this finding makes
	// the missing log coverage impossible to mistake for "quiet".
	let action = `The Cloud Run log read failed, so this run saw NO Cloud Run logs. Re-run once gcloud works: gcloud auth list && gcloud logging read 'severity>=WARNING' --project=${opts.project} --freshness=1h --limit=1.`;
	if (/Logging API 403/.test(why)) action = `The signed-in gcloud account cannot read logs in ${opts.project}. Run the sweep as an account with roles/logging.viewer there, e.g. CLOUDSDK_CORE_ACCOUNT=<owner account> npm run triage:gcp.`;
	else if (/ENOENT/.test(why)) action = 'gcloud is not installed at any known path (see scripts/lib/gcloud-path.mjs). Install the Cloud SDK, then re-run the sweep.';
	else if (/Could not create directory|configuration directory may not be writable|Permission denied/i.test(why)) action = 'gcloud cannot write its config directory, so it has no credentials here. Point it at a writable one (export CLOUDSDK_CONFIG=$HOME/.gcloud-config) and authenticate (gcloud auth login, or rely on the VM service account), then re-run the sweep.';
	else if (/reauth|invalid_grant|credential|Logging API 401/i.test(why)) action = 'gcloud auth has lapsed; only the owner can re-run `gcloud auth login` here (or set CLOUDSDK_CORE_ACCOUNT to an account that is signed in). Re-run the sweep afterwards.';
	return {
		entries: [],
		finding: {
			kind: 'deep', class: 'investigate', signature: 'log-sweep-unavailable',
			title: 'Log sweep could not read Cloud Run logs',
			severity: 'ERROR', count: 1, services: [],
			firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString(),
			sample: tail(why, 6), action,
		},
	};
}

function entryMessage(entry) {
	if (entry.textPayload != null) return entry.textPayload;
	if (entry.jsonPayload != null) {
		const p = entry.jsonPayload;
		if (typeof p.message === 'string') return p.message;
		// Sorted keys at every level: a logger that builds the same error object in a
		// different key order each time must still land in one group.
		return JSON.stringify(p, (_k, v) =>
			v && typeof v === 'object' && !Array.isArray(v)
				? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
				: v,
		);
	}
	if (entry.protoPayload != null) {
		return `${entry.protoPayload.methodName || 'audit'} ${entry.protoPayload.status?.message || ''}`.trim();
	}
	return '';
}

// Collapse volatile tokens so repeated occurrences of one signature group
// together regardless of ids, sizes, and durations embedded in the line.
export function fingerprint(message) {
	return message
		.replace(/\b0x[0-9a-fA-F]{6,}\b/g, '<hex>')
		.replace(/\b[0-9a-fA-F]{8}-[0-9a-fA-F-]{27,}\b/g, '<uuid>')
		.replace(/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g, '<addr>')
		.replace(/\bhttps?:\/\/\S+/g, '<url>')
		.replace(/\d+(\.\d+)?/g, '<n>')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 160);
}

// A classification sample cut to a flat head slice loses the one line that
// actually names the fault in a multi-frame stack trace: Python's traceback
// format always puts the exception type and message last, well past 400
// bytes of call-stack frames. Keep both ends so KNOWN_SIGNATURES regexes can
// match on either the opening context or the trailing exception line.
function headTail(message, budget) {
	if (message.length <= budget) return message;
	const half = Math.floor(budget / 2);
	return `${message.slice(0, half)}\n...\n${message.slice(-half)}`;
}

export function classify(message, services) {
	for (const sig of KNOWN_SIGNATURES) {
		if (!sig.match.test(message)) continue;
		// A signature may scope itself to specific services (e.g. a known crash in
		// one pinned third-party image); the same text from anywhere else must
		// stay unclassified so it surfaces as `investigate`.
		if (sig.services && !(services || []).some((s) => sig.services.includes(s))) continue;
		return sig;
	}
	return null;
}

function normalizePath(url) {
	try {
		const path = new URL(url).pathname;
		return path
			.replace(/\/[0-9a-fA-F]{8}-[0-9a-fA-F-]{27,}(?=\/|$)/g, '/<uuid>')
			.replace(/\/\d+(?=\/|$)/g, '/<n>')
			.replace(/\/[1-9A-HJ-NP-Za-km-z]{32,44}(?=\/|$)/g, '/<addr>');
	} catch {
		return url || '(unknown)';
	}
}

export function buildFindings(entries) {
	const appGroups = new Map();
	const httpGroups = new Map();

	for (const entry of entries) {
		const service = entry.resource?.labels?.service_name || '?';
		const ts = entry.timestamp || '';
		if (entry.httpRequest) {
			const status = entry.httpRequest.status || 0;
			if (status < 500 && status !== 429) continue; // 4xx is client behavior; 402 is the product
			const path = normalizePath(entry.httpRequest.requestUrl);
			const key = `${service} ${status} ${entry.httpRequest.requestMethod} ${path}`;
			const g = httpGroups.get(key) || {
				kind: 'http', service, status, path,
				userAgent: entry.httpRequest.userAgent || '-',
				title: `HTTP ${status} ${entry.httpRequest.requestMethod} ${path}`,
				count: 0, firstSeen: ts, lastSeen: ts,
				sample: `${entry.httpRequest.requestUrl} (ua: ${entry.httpRequest.userAgent || '-'})`,
				detail: '',
			};
			// Cloud Run rides the request's failure explanation (quota exhaustion,
			// no-instance aborts) in the request entry's textPayload; keep the first
			// one so message-based HTTP signatures can match on it.
			if (!g.detail && typeof entry.textPayload === 'string') g.detail = entry.textPayload.slice(0, 300);
			g.count++;
			if (ts < g.firstSeen) g.firstSeen = ts;
			if (ts > g.lastSeen) g.lastSeen = ts;
			httpGroups.set(key, g);
		} else {
			const message = entryMessage(entry);
			if (!message) continue;
			const fp = fingerprint(message);
			const g = appGroups.get(fp) || {
				kind: 'app', title: fp, count: 0, services: new Set(),
				severity: entry.severity || 'WARNING', firstSeen: ts, lastSeen: ts, sample: headTail(message, 400),
			};
			g.count++;
			g.services.add(service);
			if ((entry.severity || '') === 'ERROR' || (entry.severity || '').startsWith('CRIT')) g.severity = entry.severity;
			if (ts < g.firstSeen) g.firstSeen = ts;
			if (ts > g.lastSeen) g.lastSeen = ts;
			appGroups.set(fp, g);
		}
	}

	const findings = [];
	for (const g of appGroups.values()) {
		const sig = classify(g.sample, [...g.services]) || classify(g.title, [...g.services]);
		findings.push({
			kind: 'app',
			class: sig ? sig.class : 'investigate',
			signature: sig ? sig.id : null,
			title: g.title,
			severity: g.severity,
			count: g.count,
			services: [...g.services],
			firstSeen: g.firstSeen,
			lastSeen: g.lastSeen,
			sample: g.sample,
			action: sig
				? sig.action
				: `Unknown signature. Root-cause it: npm run logs -- -s ${[...g.services][0]} --grep "${g.title.split(' ').slice(0, 3).join(' ')}" --since 6h, then fix in code or add it to ${RUNBOOK} + this script's KNOWN_SIGNATURES if it is expected degradation.`,
		});
	}
	for (const g of httpGroups.values()) {
		const sig = KNOWN_HTTP_SIGNATURES.find((s) => s.test(g));
		findings.push({
			kind: 'http',
			class: sig ? sig.class : (g.status === 429 ? 'self-healing' : 'investigate'),
			signature: sig ? sig.id : null,
			title: g.title,
			severity: g.status >= 500 ? 'ERROR' : 'WARNING',
			count: g.count,
			services: [g.service],
			firstSeen: g.firstSeen,
			lastSeen: g.lastSeen,
			sample: g.sample,
			action: sig
				? sig.action
				: (g.status === 429
					? 'Rate limiter doing its job; only act on a legitimate-traffic spike.'
					: `5xx on a served route. Correlate with app logs: npm run logs -- -s ${g.service} --errors --app --since 6h, and check forge_creations if it is a generation route.`),
		});
	}

	return sortFindings(findings);
}

const sortFindings = (arr) => arr.sort((a, b) =>
	(CLASS_ORDER[a.class] - CLASS_ORDER[b.class]) || (b.count - a.count));

const CLASS_BADGE = {
	owner: '🔴 owner',
	'env-action': '🟡 env-action',
	investigate: '🟠 investigate',
	'self-healing': '🟢 self-healing',
};

const PROBE_BADGE = { ok: '✅', findings: '❗', skipped: '⏭️', error: '💥' };

function renderReport({ opts, healthz, findings, scanned, coverage, deep }) {
	const lines = [];
	lines.push(`# gcp-triage: last ${opts.since}, project ${opts.project}${opts.deep ? ' (deep sweep)' : ''}`);
	lines.push('');
	if (!healthz.reachable) {
		lines.push(`## Healthz: UNREACHABLE (${healthz.error}); treat as an outage: check the LB and three-ws-api first`);
	} else {
		lines.push(`## Healthz: ${healthz.status}${healthz.degraded.length ? ` (${healthz.degraded.map((d) => d.name || d).join(', ')})` : ' (all subsystems ok)'}`);
		for (const s of healthz.subsystems.filter((s) => s.status !== 'ok')) {
			lines.push(`  - ${s.name}: ${s.status} (${s.detail})`);
		}
	}
	lines.push('');
	if (deep) {
		lines.push(`## Deep sweep: ${deep.length} probes`);
		for (const p of deep) {
			lines.push(`  ${PROBE_BADGE[p.status] || '?'} ${p.id} [${Math.round(p.ms / 1000)}s] ${p.status}${p.note ? `: ${p.note}` : ''}`);
		}
		lines.push('');
	}
	const actionable = findings.filter((f) => f.class !== 'self-healing');
	lines.push(`## Log sweep: ${scanned} WARNING+ entries → ${findings.length} distinct signatures (${actionable.length} actionable)`);
	if (coverage?.truncated) {
		lines.push(`⚠️  Hit --limit ${opts.limit}: these entries cover only the last ${formatSpan(coverage.coveredMs)} of the ${opts.since} window (back to ${coverage.oldest}). Counts are a floor; re-run with a higher --limit for the full picture.`);
	}
	lines.push('');
	if (!findings.length) lines.push('Nothing above WARNING in the window. Production is quiet.');
	for (const f of findings) {
		lines.push(`### ${CLASS_BADGE[f.class]} ×${f.count} [${f.services.join(', ')}] ${f.title}`);
		lines.push(`    last seen ${f.lastSeen}`);
		if (f.kind === 'deep' && f.sample) {
			for (const s of f.sample.split('\n').slice(0, 8)) lines.push(`    | ${s}`);
		}
		lines.push(`    → ${f.action}`);
		lines.push('');
	}
	return lines.join('\n');
}

// A GPU-starvation finding names the symptom; the fix depends on where the free
// capacity actually is, which only the per-region capacity audit knows. Rather
// than making every triage run pay for that sweep, run it ONLY when the sweep
// already saw starvation, and fold the concrete answer into the finding.
function gpuCapacityFindings(findings) {
	const starved = findings.filter((f) => f.signature === 'gpu-quota-starved');
	if (!starved.length) return [];
	let report;
	try {
		report = auditCapacity({ project: PROJECT });
	} catch {
		return []; // capacity audit is advisory; never let it fail the sweep
	}
	if (!report) return [];
	const recs = recommendCapacity(report).filter((r) => r.priority <= 2);
	if (!recs.length) return [];
	const free = report.regions
		.filter((r) => r.headroom > 0)
		.map((r) => `${r.region} (${r.headroom} free of ${r.granted})`);
	return [{
		kind: 'capacity',
		class: 'env-action',
		signature: 'gpu-capacity-plan',
		title: 'GPU capacity plan for the starvation above',
		severity: 'WARNING',
		count: starved.reduce((n, f) => n + f.count, 0),
		services: [...new Set(starved.flatMap((f) => f.services))],
		firstSeen: starved[0].firstSeen,
		lastSeen: starved[starved.length - 1].lastSeen,
		sample: free.length ? `unpinned GPUs available in: ${free.join(', ')}` : 'no region currently has an unpinned GPU',
		action: `${recs.map((r, i) => `${i + 1}. ${r.detail} → ${r.command}`).join('  ')}  Full picture: npm run gpu. Fleet map: docs/ops/gcp-credits-plan.md.`,
	}];
}

// ---------------------------------------------------------------------------
// Deep sweep (--deep). Nine read-only probes, each wrapping an audit that
// already exists standalone in scripts/, normalized into the same findings
// stream as the log sweep. All probes run concurrently. A probe that cannot
// run is itself a finding (a blind spot is not "healthy"); a probe skipped
// for missing local secrets is reported as skipped, not silently dropped.
// ---------------------------------------------------------------------------

const nowIso = () => new Date().toISOString();
const tail = (s, n = 12) => String(s || '').trim().split('\n').slice(-n).join('\n').slice(0, 1400);

function runCommand(argv, { timeoutMs = 180000 } = {}) {
	return new Promise((resolve) => {
		const child = spawn(argv[0], argv.slice(1), { cwd: process.cwd() });
		let stdout = '';
		let stderr = '';
		let timedOut = false;
		const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
		child.stdout.on('data', (d) => { stdout += d; });
		child.stderr.on('data', (d) => { stderr += d; });
		child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr || err.message, timedOut }); });
		child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
	});
}

function deepFinding(probe, cls, title, { count = 1, services = [], sample = '', action }) {
	return {
		kind: 'deep', class: cls, signature: `deep-${probe}`, title,
		severity: cls === 'self-healing' ? 'WARNING' : 'ERROR',
		count, services, firstSeen: nowIso(), lastSeen: nowIso(),
		sample: String(sample).slice(0, 1400), action,
	};
}

async function probeVersion() {
	let body;
	try {
		const res = await fetch('https://three.ws/api/version', { signal: AbortSignal.timeout(15000) });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		body = await res.json();
	} catch (err) {
		return { status: 'findings', findings: [deepFinding('version', 'investigate', '/api/version unreachable on the live site', {
			services: ['three-ws-api'], sample: err?.message || String(err),
			action: 'The version endpoint should always answer; treat as outage-adjacent. Check three-ws-api revisions (gcloud run revisions list --service three-ws-api --region us-central1) and the LB per docs/ops/gcp-production.md.',
		})] };
	}
	const commit = body.commit || '';
	let ahead = null;
	if (commit) {
		const r = spawnSync('git', ['rev-list', '--count', `${commit}..HEAD`], { encoding: 'utf8' });
		if (r.status === 0) ahead = Number(r.stdout.trim());
	}
	const note = `prod ${body.commitShort || commit.slice(0, 9) || '?'} rev ${body.runtime?.revision || '?'}${ahead == null ? '' : `, local HEAD ${ahead} commit(s) ahead`}`;
	if (commit && ahead == null) {
		return { status: 'findings', note, findings: [deepFinding('version', 'investigate', 'deployed commit is unknown to this clone', {
			services: ['three-ws-api'], sample: `deployed commit ${commit}`,
			action: 'Production runs a commit not in local history. git fetch threews and re-check; if still unknown, the deploy came from outside this repo lineage and needs the owner to confirm what shipped.',
		})] };
	}
	return { status: 'ok', note };
}

async function probeTls() {
	// Posture, not just expiry: legacy protocols refused, AEAD-only TLS 1.2,
	// hybrid post-quantum key exchange on TLS 1.3 (scripts/lib/tls-posture.mjs).
	const findings = [];
	const notes = [];
	for (const host of ['three.ws', 'www.three.ws']) {
		const probe = await probeTlsPosture(host);
		if (!probe.tls12.ok && !probe.tls13.ok) {
			findings.push(deepFinding('tls', 'investigate', `TLS handshake to ${host} failed`, {
				sample: `TLS 1.2: ${probe.tls12.error}; TLS 1.3: ${probe.tls13.error}`,
				action: `If curl -sI https://${host} also fails this is an LB/DNS problem for that hostname; follow docs/ops/gcp-production.md. If only the probe fails, re-run npm run check:tls before acting.`,
			}));
			continue;
		}
		const { findings: posture } = evaluateTlsPosture(probe);
		const cert = posture.find((f) => f.level === 'info' && f.check === 'cert');
		notes.push(`${host} ${probe.tls13.group || 'no-tls13'}${cert ? `, ${cert.message.replace(/^leaf /, '')}` : ''}`);
		for (const f of posture.filter((x) => x.level !== 'info')) {
			findings.push(deepFinding('tls', 'env-action', `${host}: ${f.message}`, {
				sample: `npm run check:tls -- ${host}`,
				action: f.action || 'Run npm run check:tls for the full handshake table, then docs/ops/gcp-production.md ("TLS policy").',
			}));
		}
	}
	return { status: findings.length ? 'findings' : 'ok', note: notes.join('; '), findings };
}

async function probeDns() {
	// DNSSEC chain and signature expiry, CAA against the CAs our certificates
	// renew with, and SPF / DKIM / DMARC (scripts/lib/dns-posture.mjs). Failures
	// are outages or imminent ones; DNSSEC warnings (signatures close to expiry,
	// zone unsigned) are surfaced too. Other warnings are the hardening backlog
	// in docs/ops/dns-security.md and only counted in the note.
	const probe = await probeDnsPosture('three.ws', { hosts: ['three.ws', 'www.three.ws', 'privy.three.ws'], resend: true });
	const { findings: posture } = evaluateDnsPosture(probe);
	const raised = posture.filter((f) => f.level === 'fail' || (f.level === 'warn' && f.check === 'dnssec'));
	const backlog = posture.filter((f) => f.level === 'warn' && !raised.includes(f));
	const dnssec = posture.find((f) => f.check === 'dnssec');
	const note = `${dnssec ? dnssec.message.split(';')[0] : 'dnssec unknown'}; ${backlog.length} hardening warning(s): ${[...new Set(backlog.map((f) => f.check))].join(', ') || 'none'} (npm run check:dns)`;
	const findings = raised.map((f) => deepFinding('dns', 'env-action', `three.ws: ${f.message}`, {
		sample: 'npm run check:dns',
		action: f.action || 'Run npm run check:dns, then docs/ops/dns-security.md.',
	}));
	return { status: findings.length ? 'findings' : 'ok', note, findings };
}

async function probeFleet(opts) {
	// Deep mode launches the Scheduler and logging audits at the same time. The
	// Cloud SDK can serialize credential/config reads under that load, so give
	// the fleet inventory the same ceiling as the log read. A healthy 47-service
	// inventory has exceeded 90 seconds during a concurrent sweep even though
	// the identical standalone command completed successfully.
	const r = await runCommand(['gcloud', 'run', 'services', 'list', `--project=${opts.project}`, '--region=us-central1', '--format=json'], { timeoutMs: 180000 });
	if (r.code !== 0) return { status: 'error', note: tail(r.stderr, 3) };
	const services = JSON.parse(r.stdout || '[]');
	const findings = fleetFindings(services);
	const notReady = findings.reduce((n, f) => n + f.count, 0);
	if (!notReady) return { status: 'ok', note: `${services.length} services, all Ready` };
	return { status: 'findings', note: `${notReady}/${services.length} not Ready`, findings };
}

const GPU_QUOTA_RE = /quota exceeded for total allowable count of gpus/i;

/**
 * Turn `gcloud run services list` into fleet findings. A service whose revision
 * cannot start because the project's GPU quota is spoken for is not a crash:
 * switched off (ingress internal, the essentials-only plan's off switch) it is
 * an owner decision to bring back; still public it is a capacity action. Every
 * other not-Ready service is a failing revision to investigate.
 */
export function fleetFindings(services) {
	const parked = [];
	const starved = [];
	const failing = [];
	for (const s of services) {
		const name = s.metadata?.name || '?';
		const ready = (s.status?.conditions || []).find((c) => c.type === 'Ready');
		if (!ready || ready.status === 'True') continue;
		const message = (ready.message || ready.reason || 'not ready').slice(0, 160);
		const line = { name, text: `${name}: ${message}` };
		if (!GPU_QUOTA_RE.test(message)) failing.push(line);
		else if (s.metadata?.annotations?.['run.googleapis.com/ingress'] === 'internal') parked.push(line);
		else starved.push(line);
	}
	const finding = (cls, title, lines, action, severity) => ({
		...deepFinding('fleet', cls, title, {
			count: lines.length,
			services: lines.map((l) => l.name),
			sample: lines.map((l) => l.text).join('\n'),
			action,
		}),
		...(severity ? { severity } : {}),
	});
	const out = [];
	if (failing.length) {
		out.push(finding('investigate', `${failing.length} Cloud Run service(s) not Ready`, failing,
			'The latest revision is failing while an older one may still serve. gcloud run revisions list --service <name> --region us-central1, then npm run logs -- -s <name> --errors --since 6h for the crash reason. Rollback: docs/ops/gcp-production.md.'));
	}
	if (starved.length) {
		out.push(finding('env-action', `${starved.length} public GPU service(s) cannot start: GPU quota spoken for`, starved,
			'These still take traffic but no revision can get a GPU in us-central1. npm run gpu shows which region has unpinned GPUs and the command to move or free one. Fleet map: docs/ops/gcp-credits-plan.md.'));
	}
	if (parked.length) {
		out.push(finding('owner', `${parked.length} switched-off GPU service(s) waiting on GPU quota`, parked,
			'Switched off on purpose (ingress internal under the essentials-only cost plan), so nothing is served through them; a revision cannot start until GPU quota frees. Bringing one back is an owner decision: npm run gpu for capacity, then restore its ingress.', 'WARNING'));
	}
	return out;
}

async function probePages() {
	const r = await runCommand(['node', 'scripts/check-pages.mjs', '--base', 'https://three.ws'], { timeoutMs: 420000 });
	if (r.timedOut) return { status: 'error', note: 'live page sweep timed out after 7 minutes' };
	const out = `${r.stdout}\n${r.stderr}`;
	if (r.code === 0) {
		const m = out.match(/all (\d+) declared pages reachable/);
		return { status: 'ok', note: m ? `all ${m[1]} advertised pages reachable` : 'all advertised pages reachable' };
	}
	const summary = summarizePageCheckFailure(out);
	return { status: 'findings', note: `${summary.count} page(s) failing`, findings: [deepFinding('pages', 'investigate', 'advertised pages failing on the live site', {
		count: summary.count, services: ['three-ws-api'], sample: summary.sample,
		action: 'Each failing path is advertised in the sitemap and llms.txt. The sweep output states whether it is a routing bug or deploy lag (route landed after the running image). Routing bug: add the vercel.json rewrite and vite input, commit. Deploy lag: note it for the next owner-approved deploy.',
	})] };
}

export function summarizePageCheckFailure(output) {
	const out = String(output || '');
	const unreachable = Number(out.match(/(\d+) unreachable page\(s\)/)?.[1] || 0);
	const wrong = Number(out.match(/(\d+) page\(s\) answered 200 with another page's content/)?.[1] || 0);
	const count = unreachable + wrong || 1;
	const lines = out.split('\n').filter((line) => {
		if (!line.includes('[check-pages]')) return false;
		if (/\d+\/\d+…/.test(line) || line.includes(' sweeping ')) return false;
		return true;
	}).slice(-20);
	return { count, sample: lines.join('\n').slice(0, 1400) };
}

async function probeCronDrift() {
	const r = await runCommand(['node', 'scripts/check-cron-drift.mjs', '--json'], { timeoutMs: 120000 });
	let report;
	try { report = JSON.parse(r.stdout); } catch { return { status: 'error', note: tail(r.stderr || r.stdout, 3) }; }
	if (report.liveError) return { status: 'error', note: `Cloud Scheduler unreadable: ${report.liveError}` };
	const cats = [
		['invalid expression', report.invalid], ['duplicate job id', report.duplicates],
		['missing in Cloud Scheduler', report.missing], ['schedule mismatch', report.mismatched],
		['not enabled', report.paused],
	].filter(([, rows]) => rows?.length);
	if (!cats.length) return { status: 'ok', note: `${report.declared} declared crons in sync with Cloud Scheduler` };
	const sample = cats.map(([label, rows]) => `${label} (${rows.length}): ${rows.slice(0, 5).map((x) => x.path || x.id).join(', ')}`).join('\n');
	return { status: 'findings', note: cats.map(([l, rows]) => `${rows.length} ${l}`).join(', '), findings: [deepFinding('cron-drift', 'env-action', 'cron declarations drifted from Cloud Scheduler', {
		count: cats.reduce((n, [, rows]) => n + rows.length, 0), sample,
		action: 'Re-sync Cloud Scheduler from vercel.json with node scripts/create-gcp-scheduler.mjs. That is config-only and leaves run state alone, so a missing job is created ENABLED and a mismatched schedule is corrected without disturbing the rest of the fleet. A NOT ENABLED job can be a deliberate incident hold: resume that one job by name (gcloud scheduler jobs resume cron--api-cron-<name>, note the double hyphen) rather than passing --resume, which restarts every job. Invalid or duplicate declarations are code fixes in vercel.json.',
	})] };
}

async function probeCronLiveness() {
	const r = await runCommand(['node', 'scripts/audit-cron-liveness.mjs', '--static', '--json'], { timeoutMs: 300000 });
	let report;
	try { report = JSON.parse(r.stdout); } catch { return { status: 'error', note: tail(r.stderr || r.stdout, 3) }; }
	const bad = (report.crons || []).filter((c) => c.verdict === 'DEAD' || c.verdict === 'BROKEN' || c.verdict === 'UNGATED');
	if (!bad.length) return { status: 'ok', note: `${report.declared} crons route, resolve, and load` };
	const sample = bad.slice(0, 10).map((c) => `${c.verdict} ${c.path} (${c.notes?.[0] || c.handler || 'no detail'})`).join('\n');
	return { status: 'findings', note: `${bad.length} cron(s) dead/broken/ungated`, findings: [deepFinding('cron-liveness', 'investigate', `${bad.length} declared cron(s) cannot actually run`, {
		count: bad.length, sample,
		action: 'DEAD = no route or handler resolves; BROKEN = the handler throws at load; UNGATED = it runs for anonymous callers (security fix: gate on CRON_SECRET). Reproduce with npm run audit:cron-liveness, fix in code, commit. These fail silently in production: Cloud Scheduler keeps reporting success.',
	})] };
}

async function probeDbMigrations() {
	const r = await runCommand(['node', 'scripts/apply-migrations.mjs', '--check'], { timeoutMs: 90000 });
	if (r.code === 0) return { status: 'ok', note: 'no pending DB migrations' };
	if (r.code === 4) {
		return { status: 'findings', note: 'pending migrations', findings: [deepFinding('db-migrations', 'investigate', 'DB migrations pending against the database', {
			sample: tail(r.stdout, 10),
			action: 'npm run db:status lists them. db:migrate applies EVERY pending migration immediately with no dry run, so apply only in coordination with the deploy that needs the schema. The deploy gate (npm run db:check) fails until this is resolved.',
		})] };
	}
	if (/DATABASE_URL/i.test(r.stderr + r.stdout)) return { status: 'skipped', note: 'no DATABASE_URL in this environment' };
	return { status: 'error', note: tail(r.stderr || r.stdout, 3) };
}

async function probeServiceWallets() {
	if (!existsSync('.env')) return { status: 'skipped', note: 'no .env with signer secrets here' };
	const r = await runCommand(['node', '--env-file=.env', 'scripts/audit-service-wallets.mjs'], { timeoutMs: 300000 });
	if (r.timedOut) return { status: 'error', note: 'wallet audit timed out' };
	const lines = r.stdout.split('\n').map((l) => l.trim());
	// `✗` = the chain was read and the money is wrong (owner). `‼` = the balance
	// could not be read at all (investigate). Reporting an unreadable wallet as a
	// funding emergency is the 2026-08-07 false alarm this split exists to stop.
	const issues = lines.filter((l) => l.startsWith('✗'));
	const unread = lines.filter((l) => l.startsWith('‼'));
	if (r.code === 0 && !issues.length && !unread.length) return { status: 'ok', note: 'service wallets above floors, advertised keys consistent' };
	const findings = [];
	if (issues.length) {
		findings.push(deepFinding('service-wallets', 'owner', 'service wallet balances or advertised keys failing audit', {
			count: issues.length, sample: issues.join('\n'),
			action: `Money surface; diagnose before concluding the owner must fund. Below-floor balances: run the self-heal first (POST /api/cron/treasury-topup reclaim leg, then /api/cron/economy-rebalance) per ${RUNBOOK} §x402-wallets-dry, or the x402-economy-triage agent. A fee-payer/payTo mismatch is env config on the Cloud Run service, not funding.`,
		}));
	}
	if (unread.length) {
		findings.push(deepFinding('service-wallets-unreadable', 'investigate', 'wallet balances could not be read, so funding state is unverified', {
			count: unread.length, sample: unread.join('\n'),
			action: 'NOT a funding verdict: the audit could not reach a working Solana RPC lane for these wallets. Check healthz rpc_lanes for how many lanes are cooling, then re-run the audit once a lane recovers. Do not fund or rebalance anything off an unreadable balance.',
		}));
	}
	if (findings.length) {
		const parts = [issues.length ? `${issues.length} wallet issue(s)` : '', unread.length ? `${unread.length} unreadable` : ''].filter(Boolean);
		return { status: 'findings', note: parts.join(', '), findings };
	}
	return { status: 'error', note: tail(r.stderr || r.stdout, 3) };
}

async function probeCustodialKeys() {
	if (!existsSync('.env')) return { status: 'skipped', note: 'no .env with DB/encryption secrets here' };
	const r = await runCommand(['node', 'scripts/audit-custodial-key-health.mjs', '--json'], { timeoutMs: 300000 });
	// Exit 4 is a complete report whose only failure is shared WALLET_ENCRYPTION_KEY and JWT_SECRET values; it is parsed below.
	if ((r.code !== 0 && r.code !== 4) || r.timedOut) {
		// Exit 3 with a structured error is the audit refusing to guess: no
		// decryption key is configured here, so every wallet would read as
		// undecryptable and a 100%-stranded verdict would be an artifact of this
		// machine. Match on the code, not on prose that can be reworded.
		let blocked;
		try { blocked = JSON.parse(r.stdout); } catch { blocked = null; }
		if (blocked?.error === 'no_decryption_key') return { status: 'skipped', note: 'custodial audit has no decryption key here' };
		if (/DATABASE_URL|WALLET_ENCRYPTION_KEY/i.test(r.stderr + r.stdout)) return { status: 'skipped', note: 'custodial audit secrets not present' };
		return { status: 'error', note: tail(r.stderr || r.stdout, 3) };
	}
	let report;
	try { report = JSON.parse(r.stdout); } catch { return { status: 'error', note: 'unparseable custodial audit output' }; }
	const strandedFunded = report.counts?.stranded_funded || 0;
	const strandedUnread = report.counts?.stranded_unread || 0;
	const findings = [];
	// A "0 SOL stranded" verdict is only trustworthy if every undecryptable
	// wallet actually got a balance read. When the audit's RPC lane fails, its
	// own sum() now skips unread addresses instead of coalescing them to zero
	// (2026-08-09 fix), so surface that here too rather than reporting "ok".
	if (strandedUnread) {
		const sample = (report.unread_stranded || []).slice(0, 6).map((w) => `${w.address} ${w.platform ? 'platform' : 'CUSTOMER'} (${w.reason})`).join('\n');
		findings.push(deepFinding('custodial-keys-unread', 'investigate', `${strandedUnread} undecryptable wallet(s) never got a balance read, so "stranded" is unknown for them`, {
			count: strandedUnread, sample,
			action: 'NOT a "0 stranded" verdict: the audit could not reach a working Solana RPC lane for these wallets. Check healthz rpc_lanes for how many lanes are cooling, then re-run once a lane recovers.',
		}));
	}
	if (report.key_separation?.status === 'shared') {
		findings.push(deepFinding('custodial-key-shared-with-jwt', 'owner', 'WALLET_ENCRYPTION_KEY and JWT_SECRET are the same secret', {
			count: 1, sample: `fingerprint ${report.key_separation.wallet_fp}`,
			action: 'A session-secret leak would open every custodial wallet, and rotating JWT_SECRET would brick them. Owner runs the verified re-seal in docs/ops/wallet-key-migration.md (scripts/reseal-custodial-wallets.mjs, dry run first).',
		}));
	}
	const note = `${report.wallets} wallets, ${report.undecryptable} undecryptable, ${strandedUnread ? 'unknown (unread)' : `${report.sol?.stranded ?? 0}`} SOL stranded`;
	if (strandedFunded) {
		const sample = (report.top_stranded || []).slice(0, 6).map((w) => `${w.sol} SOL ${w.address} ${w.platform ? 'platform' : 'CUSTOMER'} (${w.reason})`).join('\n');
		findings.push(deepFinding('custodial-keys', 'owner', `${strandedFunded} funded custodial wallet(s) behind undecryptable keys`, {
			count: strandedFunded, sample,
			action: 'These balances are invisible to treasury self-heal and, for customer wallets, block withdrawals (support obligation; escalate those first). Usual cause is a WALLET_ENCRYPTION_KEY rotation; scripts/rekey-stale-launch-wallets.mjs documents the recovery path.',
		}));
	}
	if (findings.length) return { status: 'findings', note, findings };
	return { status: 'ok', note };
}

const DEEP_PROBES = {
	version: probeVersion,
	tls: probeTls,
	dns: probeDns,
	fleet: probeFleet,
	pages: probePages,
	'cron-drift': probeCronDrift,
	'cron-liveness': probeCronLiveness,
	'db-migrations': probeDbMigrations,
	'service-wallets': probeServiceWallets,
	'custodial-keys': probeCustodialKeys,
};

async function runDeepSweep(opts) {
	const ids = DEEP_PROBE_IDS.filter((id) => !opts.skip.includes(id));
	return Promise.all(ids.map(async (id) => {
		const started = Date.now();
		let result;
		try {
			result = await DEEP_PROBES[id](opts);
		} catch (err) {
			result = { status: 'error', note: (err?.message || String(err)).slice(0, 300) };
		}
		const probe = { id, ms: Date.now() - started, status: result.status, note: result.note || '', findings: result.findings || [] };
		if (probe.status === 'error' && !probe.findings.length) {
			probe.findings = [deepFinding(id, 'investigate', `deep probe "${id}" could not run`, {
				sample: probe.note,
				action: `The sweep is blind on this surface until the probe runs. Re-run it standalone (see DEEP_PROBES in scripts/gcp-triage.mjs for the underlying command) and fix whatever stops it.`,
			})];
		}
		return probe;
	}));
}

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	// Kick the deep probes off first: they are child processes and run
	// concurrently with the asynchronous gcloud log read.
	const deepPromise = opts.deep ? runDeepSweep(opts) : Promise.resolve(null);
	const [healthz, logRead] = await Promise.all([
		fetchHealthz(),
		readLogs(opts),
	]);
	const { entries } = logRead;
	const coverage = logCoverage(entries, opts);
	const findings = buildFindings(entries);
	if (logRead.finding) findings.push(logRead.finding);
	findings.push(...gpuCapacityFindings(findings));
	const deep = await deepPromise;
	if (deep) {
		for (const p of deep) findings.push(...p.findings);
		sortFindings(findings);
	}
	const actionable = findings.filter((f) => f.class !== 'self-healing');
	const unhealthy = !healthz.reachable
		|| (healthz.degraded && healthz.degraded.length > 0)
		|| actionable.length > 0;

	if (opts.json) {
		process.stdout.write(JSON.stringify({
			generatedAt: new Date().toISOString(),
			window: opts.since,
			project: opts.project,
			scannedEntries: entries.length,
			logLimit: opts.limit,
			logCoverage: coverage,
			healthz,
			deep: deep ? deep.map(({ findings: _f, ...rest }) => rest) : null,
			findings,
			actionable: actionable.length,
			healthy: !unhealthy,
		}, null, 2) + '\n');
	} else {
		console.log(renderReport({ opts, healthz, findings, scanned: entries.length, coverage, deep }));
	}
	process.exit(unhealthy ? 1 : 0);
}

const invokedDirectly = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (invokedDirectly) await main();
