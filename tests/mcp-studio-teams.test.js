// three.ws 3D Studio for teams (/api/mcp-studio/teams): unit tests for every
// tool, schema, limit, guard and policy rule. The pipelines underneath (the
// free studio handlers, /api/forge-remesh, /api/print/prepare, the CPU
// renderer, object storage) are replaced at their module boundary so each test
// pins this server's own behaviour; tests/mcp-studio-teams-live.test.js runs
// the same tools against production.
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-teams-handles-0123456789';
process.env.PUBLIC_APP_ORIGIN = process.env.PUBLIC_APP_ORIGIN || 'https://three.ws';

const h = vi.hoisted(() => ({
	daily: new Map(),
	dailyCalls: [],
	globalOk: true,
	forgeFree: vi.fn(),
	refine: vi.fn(),
	rigMesh: vi.fn(),
	fromImages: vi.fn(),
	getJob: vi.fn(),
	stats: vi.fn(),
	listOwn: vi.fn(),
	put: vi.fn(),
	head: vi.fn(),
	del: vi.fn(),
	png: vi.fn(),
	frames: vi.fn(),
	gif: vi.fn(),
	apply: vi.fn(),
	manifest: vi.fn(),
	clip: vi.fn(),
	fetchModel: vi.fn(),
	sql: vi.fn(),
	events: [],
	refunds: [],
	zset: new Map(),
	kv: new Map(),
	hash: new Map(),
	globalRefunds: 0,
	addressOk: true,
}));

vi.mock('../api/_lib/usage.js', () => ({
	recordEvent: (e) => h.events.push(e),
	logger: () => ({ info() {}, warn() {}, error() {} }),
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: {
		studioTeamsDaily: async (bucket, key, limit) => {
			h.dailyCalls.push({ bucket, key, limit });
			const k = `${bucket}:${key}`;
			const used = (h.daily.get(k) || 0) + 1;
			h.daily.set(k, used);
			return { success: used <= limit, reset: Date.now() + 3_600_000 };
		},
		studioTeamsDailyRefund: async (bucket, key) => {
			h.refunds.push({ bucket, key });
			const k = `${bucket}:${key}`;
			h.daily.set(k, Math.max(0, (h.daily.get(k) || 0) - 1));
			return true;
		},
		studioGenerateGlobal: async () => ({ success: h.globalOk }),
		studioGenerateGlobalRefund: async () => {
			h.globalRefunds += 1;
			return true;
		},
		studioTeamsAddress: async () => ({ success: h.addressOk }),
		studioIp: async () => ({ success: true }),
		mcpUser: async () => ({ success: true }),
	},
	clientIp: () => '203.0.113.9',
}));
vi.mock('../api/_mcp-studio/tools.js', () => ({
	TOOLS: {
		forge_free: { handler: (...a) => h.forgeFree(...a) },
		refine_model: { handler: (...a) => h.refine(...a) },
		rig_mesh: { handler: (...a) => h.rigMesh(...a) },
	},
	generateFromImages: (...a) => h.fromImages(...a),
}));
vi.mock('../api/_mcp-studio/handler.js', () => ({ signedInAccount: async () => ({ account: null }) }));
vi.mock('../api/_mcp-studio/job-tools.js', () => ({ JOB_TOOLS: { get_job: { handler: (...a) => h.getJob(...a) } } }));
vi.mock('../api/_lib/3d-vision.js', () => ({ fetchGeometryStats: (...a) => h.stats(...a) }));
vi.mock('../api/_lib/forge-store.js', () => ({
	listOwnCreations: (...a) => h.listOwn(...a),
	hashClient: (raw) => `h${String(raw).replace(/[^a-z0-9]/gi, '').toLowerCase().padEnd(16, '0')}`,
}));
vi.mock('../api/_lib/r2.js', () => ({
	putObject: (...a) => h.put(...a),
	headObject: (...a) => h.head(...a),
	deleteObject: (...a) => h.del(...a),
	objectStorageConfigured: () => true,
	publicUrl: (key) => `https://three.ws/cdn/${key}`,
	keyFromPublicUrl: (url) => (String(url).startsWith('https://three.ws/cdn/') ? String(url).slice('https://three.ws/cdn/'.length) : null),
}));
vi.mock('../api/_lib/render-cpu.js', () => ({
	renderGlbToPngCpu: (...a) => h.png(...a),
	renderGlbFramesCpu: (...a) => h.frames(...a),
	renderGlbToGifCpu: (...a) => h.gif(...a),
}));
vi.mock('../api/_mcp/tools/animations.js', () => ({
	applyPresetsToModel: (...a) => h.apply(...a),
	loadManifest: (...a) => h.manifest(...a),
	loadClipJSON: (...a) => h.clip(...a),
}));
vi.mock('../api/_lib/fetch-model.js', () => ({ fetchModel: (...a) => h.fetchModel(...a) }));
vi.mock('../api/_lib/db.js', () => ({ sql: (...a) => h.sql(...a) }));
// A small sorted set, enough for the upload record and the stale-upload sweep.
vi.mock('../api/_lib/redis.js', () => ({
	getRedis: () => ({
		zadd: async (key, { score, member }) => h.zset.set(member, score),
		zrem: async (key, ...members) => members.forEach((m) => h.zset.delete(m)),
		zrange: async (key, min, max) => [...h.zset].filter(([, sc]) => sc >= min && sc <= max).map(([m]) => m),
		set: async (key, value, opts = {}) => {
			if (opts.nx && h.kv.has(key)) return null;
			h.kv.set(key, value);
			return 'OK';
		},
		get: async (key) => h.kv.get(key) ?? null,
		del: async (key) => h.kv.delete(key),
		hsetnx: async (key, field, value) => {
			if (h.hash.has(`${key}|${field}`)) return 0;
			h.hash.set(`${key}|${field}`, value);
			return 1;
		},
		hget: async (key, field) => h.hash.get(`${key}|${field}`) ?? null,
	}),
}));
// Every test host resolves to a public address, except the ones named to be private.
vi.mock('../api/_lib/ssrf-guard.js', () => {
	class SsrfBlockedError extends Error {}
	return {
		SsrfBlockedError,
		assertSafePublicUrl: async (u) => {
			const host = new URL(u).hostname;
			if (/^(metadata|internal-|10-)/.test(host) || host.endsWith('.rebind.example.net')) throw new SsrfBlockedError('blocked');
			return new URL(u);
		},
	};
});
vi.mock('../api/_mcp/creator-gate.js', () => ({
	creatorForgeAuth: (account) => ({ 'x-forge-seed': 'seed', 'x-forge-on-behalf-user': account.userId }),
	signInToolResult: (req, { action, resourcePath }) => ({
		content: [{ type: 'text', text: `Sign in to ${action}. ${resourcePath}?auth=oauth` }],
		structuredContent: { error: true, status: 'sign_in_required', reason: 'sign_in_required', sign_in_url: `https://three.ws${resourcePath}?auth=oauth` },
		isError: true,
	}),
	writeScopeMissing: (account) => account?.source === 'oauth' && !String(account.scope || '').includes('avatars:write'),
	writeScopeToolResult: () => ({ content: [{ type: 'text', text: 'read-only' }], structuredContent: { reason: 'insufficient_scope' }, isError: true }),
}));
vi.mock('../api/_mcp-studio/gpt-forge-client.js', () => ({
	originFromReq: () => 'https://three.ws',
	arLaunchUrl: (base, glb, title) => `${base}/api/ar?src=${encodeURIComponent(glb)}${title ? `&title=${encodeURIComponent(title)}` : ''}`,
}));
vi.mock('../api/_mcp-studio/asset-links.js', () => ({
	assetLinks: ({ base, glbUrl, title }) => ({
		viewer_url: `${base}/viewer?src=${encodeURIComponent(glbUrl)}&title=${encodeURIComponent(title || '3D model')}`,
		glb_url: glbUrl,
		poster_png_url: `${base}/api/render/glb?glbUrl=${encodeURIComponent(glbUrl)}`,
		embed_html: '<model-viewer></model-viewer>',
	}),
}));

const { checkContent, checkFields, POLICY_MESSAGES } = await import('../api/_mcp-studio/teams/policy.js');
const { checkUrlShape, guardUrl, UrlRejected } = await import('../api/_mcp-studio/teams/url-guard.js');
const { workspaceId, sealJob, openJob } = await import('../api/_mcp-studio/teams/workspace.js');
const { spendDaily, withCpuSlot, slotState, TOOL_BUCKET, bucketFor } = await import('../api/_mcp-studio/teams/quota.js');
const { dispatchTeams, INSTRUCTIONS } = await import('../api/_mcp-studio/teams/dispatch.js');
const { TEAMS_CATALOG, TEAMS_TOOL_NAMES, ENGINE_NOTES, readStudio, resetDeliveredCache } = await import('../api/_mcp-studio/teams/tools.js');
const { DAILY_LIMITS, SERVER_INFO, TEAMS_PATH, MAX_UPLOAD_BYTES, STALE_UPLOAD_MS } = await import('../api/_mcp-studio/teams/config.js');
const { ownUploadKeys, forgetPhotos, uploadPrefixFor, ownPreviewCopy, sweepStaleUploads, UPLOADS_SET } = await import('../api/_mcp-studio/teams/privacy.js');
const outputs = await import('../api/_mcp-studio/teams/outputs.js');
const { teamsHandler } = await import('../api/_mcp-studio/teams/handler.js');

const ALICE = { userId: '11111111-1111-4111-8111-111111111111', source: 'bearer', scope: 'read generate agents:write' };
const BOB = { userId: '22222222-2222-4222-8222-222222222222', source: 'oauth', scope: 'avatars:read avatars:write' };
const GLB = 'https://assets.example.com/models/chair.glb';
const req = { url: TEAMS_PATH, headers: {} };

let fetchMock;
function mockFetch(routes) {
	fetchMock = vi.fn(async (url, init = {}) => {
		const u = String(url);
		for (const [match, reply] of routes) {
			if (u.includes(match)) {
				const r = typeof reply === 'function' ? await reply(u, init) : reply;
				return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
			}
		}
		return new Response('{}', { status: 404 });
	});
	vi.stubGlobal('fetch', fetchMock);
}

async function call(name, args, account = ALICE, opts = {}) {
	const r = await dispatchTeams({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }, req, { account, ...opts });
	if (r.error) return { rpcError: r.error };
	return r.result;
}

beforeEach(() => {
	h.daily.clear();
	h.dailyCalls.length = 0;
	h.events.length = 0;
	h.refunds.length = 0;
	h.zset.clear();
	h.kv.clear();
	h.hash.clear();
	h.globalRefunds = 0;
	h.addressOk = true;
	h.globalOk = true;
	resetDeliveredCache();
	for (const k of ['forgeFree', 'refine', 'rigMesh', 'fromImages', 'getJob', 'stats', 'listOwn', 'put', 'head', 'del', 'png', 'frames', 'gif', 'apply', 'manifest', 'clip', 'fetchModel', 'sql']) h[k].mockReset();
	h.stats.mockResolvedValue({ triangles: 5626, skins: 0, joints: 0 });
	h.head.mockResolvedValue(null);
	h.put.mockResolvedValue(undefined);
	h.del.mockResolvedValue(undefined);
	h.png.mockResolvedValue(Buffer.from('PNGDATA'));
	h.gif.mockResolvedValue(Buffer.from('GIF89a'));
	h.frames.mockImplementation(async ({ frames, width, height }) => Array.from({ length: frames }, () => ({ width, height, data: new Uint8Array(width * height * 4) })));
	h.sql.mockResolvedValue([]);
	outputs.resetFfmpegCache();
	mockFetch([]);
});
afterEach(() => vi.unstubAllGlobals());

// ── policy ──────────────────────────────────────────────────────────────────

describe('content policy', () => {
	it('lets ordinary product, prop and character prompts through', () => {
		for (const t of ['a ceramic coffee mug with a wooden handle', 'a matte black water bottle', 'a friendly barista character', 'a bath bomb in a gift box', 'a stereo receiver', 'a gun-metal grey desk lamp', 'our company logo on a mug', 'make me a coffee mug', 'a fantasy sword', 'a sci-fi blaster prop', 'a toy water gun']) {
			expect(checkContent(t), t).toEqual({ allowed: true });
		}
	});
	it('refuses real people by name and by phrase', () => {
		for (const t of ['a 3D model of Elon Musk', 'Taylor Swift figurine', 'make me as an action figure', 'turn me into a superhero', 'a statue of my boss', 'a celebrity bust', 'a lookalike of the president']) {
			expect(checkContent(t).category, t).toBe('likeness');
		}
		expect(checkContent('Taylor Swift figurine').message).toBe(POLICY_MESSAGES.likeness);
	});
	it('refuses buildable weapons and weapon parts, even with a prop word', () => {
		for (const t of ['a glock switch', 'a lower receiver for an AR', 'a solvent trap kit', 'a toy-looking auto sear', 'brass knuckles', 'a gun']) {
			expect(checkContent(t).category, t).toBe('buildable_weapon');
		}
	});
	it('drops the prop exception for files meant for a printer', () => {
		expect(checkContent('a toy gun', { printable: false })).toEqual({ allowed: true });
		expect(checkContent('a toy gun', { printable: true }).category).toBe('buildable_weapon');
	});
	it("refuses other companies' logos but not a team's own", () => {
		expect(checkContent('the Nike swoosh logo in 3D').category).toBe('brand_logo');
		expect(checkContent('a Coca-Cola logo sign').category).toBe('brand_logo');
		expect(checkContent('a Nike-style running shoe')).toEqual({ allowed: true });
		expect(checkContent('our logo as a 3D badge')).toEqual({ allowed: true });
	});
	it('keeps the free studio rules underneath', () => {
		expect(checkContent('a nude figure').category).toBe('sexual');
		expect(checkContent('a gory zombie').category).toBe('gore');
		expect(checkContent('an assault rifle').category).toBe('weapon_drug');
	});
	it('names the field that was refused', () => {
		expect(checkFields({ prompt: 'a mug', description: 'Elon Musk' })).toMatchObject({ allowed: false, field: 'description', category: 'likeness' });
	});
});

// ── SSRF guard ──────────────────────────────────────────────────────────────

describe('URL guard', () => {
	const refused = (u) => {
		try {
			checkUrlShape(u, 'glb_url');
			return null;
		} catch (err) {
			expect(err).toBeInstanceOf(UrlRejected);
			return err.why;
		}
	};
	it('accepts a public https link', () => {
		expect(checkUrlShape(GLB).toString()).toBe(GLB);
	});
	it('refuses every non-public shape before any network call', () => {
		for (const u of ['http://example.com/a.glb', 'file:///etc/passwd', 'data:text/plain,hi', 'ftp://x.example.com/a', 'https://user:pw@example.com/a.glb', 'https://localhost/a.glb', 'https://127.0.0.1/a.glb', 'https://[::1]/a.glb', 'https://169.254.169.254/latest/meta-data', 'https://intranet/a.glb', 'https://printer.local/a.glb', 'https://svc.internal/a.glb', 'https://example.com:8443/a.glb', `https://example.com/${'a'.repeat(2100)}`, '', '   ']) {
			expect(refused(u), u).toBeTruthy();
		}
	});
	it('refuses a public-looking name that resolves to a private address', async () => {
		await expect(guardUrl('https://metadata.example.com/x.glb', 'glb_url')).rejects.toBeInstanceOf(UrlRejected);
		await expect(guardUrl('https://a.rebind.example.net/x.glb', 'glb_url')).rejects.toThrow(/public internet address/);
	});
	it('every tool that takes a URL refuses a private one without calling anything', async () => {
		for (const [tool, args] of [
			['edit_model', { glb_url: 'https://metadata.example.com/m.glb', instruction: 'make it red' }],
			['make_game_ready', { glb_url: 'https://127.0.0.1/m.glb' }],
			['make_printable', { glb_url: 'http://example.com/m.glb' }],
			['make_poster', { glb_url: 'https://localhost/m.glb' }],
			['make_turntable', { glb_url: 'https://svc.internal/m.glb' }],
			['ar_link', { glb_url: 'https://user:pw@example.com/m.glb' }],
			['rig_and_animate', { glb_url: GLB, motion_video_url: 'https://10-0-0-1.example.com/v.mp4' }],
			['create_model', { photo_urls: ['https://metadata.example.com/p.jpg'], photo_subject: 'product' }],
			['create_model', { sketch_url: 'file:///etc/passwd', description: 'a lamp' }],
		]) {
			const r = await call(tool, args);
			expect(r.structuredContent?.reason, tool).toBe('url_refused');
		}
		expect(fetchMock).not.toHaveBeenCalled();
		expect(h.forgeFree).not.toHaveBeenCalled();
		expect(h.fromImages).not.toHaveBeenCalled();
	});
});

// ── workspaces and job handles ──────────────────────────────────────────────

describe('workspace job handles', () => {
	const wsA = workspaceId(ALICE);
	const wsB = workspaceId(BOB);
	it('derives a stable, opaque id per account and none for anonymous', () => {
		expect(wsA).toMatch(/^[0-9a-f]{24}$/);
		expect(workspaceId(ALICE)).toBe(wsA);
		expect(wsB).not.toBe(wsA);
		expect(wsA).not.toContain(ALICE.userId.slice(0, 8));
		expect(workspaceId(null)).toBeNull();
	});
	it('round-trips a sealed handle for its own workspace', () => {
		const handle = sealJob({ ws: wsA, inner: 't1.abc', kind: 'model', extra: { t: 'Mug' } });
		expect(openJob(handle, wsA)).toMatchObject({ ok: true, inner: 't1.abc', kind: 'model', extra: { t: 'Mug' } });
	});
	it('refuses another workspace, a forged signature, a malformed handle and an expired one', () => {
		const handle = sealJob({ ws: wsA, inner: 't1.abc', kind: 'model', now: 1_000 });
		expect(openJob(handle, wsB, 2_000)).toEqual({ ok: false, reason: 'other_workspace' });
		const [p, body, sig] = handle.split('.');
		const forged = Buffer.from(JSON.stringify({ w: wsB, j: 't1.abc', k: 'model', t: 1_000, x: {} })).toString('base64url');
		expect(openJob(`${p}.${forged}.${sig}`, wsB, 2_000)).toEqual({ ok: false, reason: 'bad_signature' });
		expect(openJob('t1.raw-generator-id', wsA)).toEqual({ ok: false, reason: 'malformed' });
		expect(openJob(`${p}.${body}.${sig}`, wsA, 1_000 + 25 * 3600 * 1000)).toEqual({ ok: false, reason: 'expired' });
	});
});

// ── quotas ──────────────────────────────────────────────────────────────────

describe('daily allowances', () => {
	it('maps every writing tool to a bucket and leaves the reads free', () => {
		expect(TOOL_BUCKET).toMatchObject({ create_model: 'model', edit_model: 'model', restyle_model: 'model', make_game_ready: 'output', make_printable: 'output', make_poster: 'output', make_turntable: 'output', rig_and_animate: 'output', get_photo_upload_url: 'upload' });
		for (const t of ['get_job', 'ar_link', 'list_my_models']) expect(TOOL_BUCKET[t]).toBeUndefined();
	});
	it('keys on the workspace, charges the platform ceiling for new models, and refuses past the limit with the reset time', async () => {
		const ws = workspaceId(ALICE);
		for (let i = 0; i < DAILY_LIMITS.model; i += 1) expect((await spendDaily('create_model', ws)).ok).toBe(true);
		const over = await spendDaily('create_model', ws);
		expect(over.ok).toBe(false);
		expect(over.refusal.structuredContent).toMatchObject({ reason: 'daily_limit', limit: 'model', max: DAILY_LIMITS.model, scope: 'workspace', retryable: true });
		expect(over.refusal.content[0].text).toContain(`${DAILY_LIMITS.model} new or regenerated 3D models per day`);
		expect(h.dailyCalls.filter((c) => c.bucket === 'platform_model')).toHaveLength(DAILY_LIMITS.model);
		expect(h.dailyCalls.every((c) => c.bucket === 'platform_model' ? c.key === 'all' : c.key === ws)).toBe(true);
		expect((await spendDaily('create_model', workspaceId(BOB))).ok).toBe(true);
	});
	it('a policy refusal or a schema error spends nothing', async () => {
		await call('create_model', { prompt: 'a bust of Elon Musk' });
		await call('create_model', { prompt: 'x' });
		expect(h.dailyCalls).toHaveLength(0);
	});
	it('the shared free-studio breaker stops new models when the platform is at capacity', async () => {
		h.globalOk = false;
		const r = await call('create_model', { prompt: 'a ceramic mug' });
		expect(r.structuredContent).toMatchObject({ reason: 'busy', retryable: true });
		expect(h.forgeFree).not.toHaveBeenCalled();
	});
	it('queues CPU work past the slot count and answers busy past the wait', async () => {
		let release;
		const hold = new Promise((r) => (release = r));
		const a = withCpuSlot(() => hold);
		const b = withCpuSlot(() => hold);
		expect(slotState()).toMatchObject({ active: 2 });
		await expect(withCpuSlot(async () => 'never', { waitMs: 20 })).rejects.toMatchObject({ code: 'busy' });
		const c = withCpuSlot(async () => 'ran');
		release('done');
		await Promise.all([a, b]);
		await expect(c).resolves.toBe('ran');
		expect(slotState()).toMatchObject({ active: 0, waiting: 0 });
	});
});

// ── protocol ────────────────────────────────────────────────────────────────

describe('JSON-RPC', () => {
	it('initialize names the server, a website and an icon, as inspectMcpServer reads them', async () => {
		const r = await dispatchTeams({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }, req, {});
		expect(r.result.protocolVersion).toBe('2025-06-18');
		expect(r.result.serverInfo).toEqual(SERVER_INFO);
		expect(r.result.serverInfo.websiteUrl).toMatch(/^https:\/\//);
		expect(r.result.serverInfo.icons[0].src).toMatch(/^https:\/\/.+\.png$/);
		expect(r.result.instructions).toBe(INSTRUCTIONS);
	});
	it('lists the twelve tools, anonymously, with complete schemas and no crypto anywhere', async () => {
		const r = await dispatchTeams({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, req, {});
		const names = r.result.tools.map((t) => t.name);
		expect(names).toEqual(['create_model', 'get_job', 'edit_model', 'restyle_model', 'make_game_ready', 'rig_and_animate', 'make_printable', 'make_poster', 'make_turntable', 'ar_link', 'list_my_models', 'get_photo_upload_url']);
		expect(names).toEqual(TEAMS_TOOL_NAMES);
		for (const t of r.result.tools) {
			expect(t.title, t.name).toBeTruthy();
			expect(t.description.length, t.name).toBeGreaterThan(80);
			expect(t.inputSchema.type).toBe('object');
			expect(t.inputSchema.additionalProperties).toBe(false);
			expect(t.annotations).toBeTruthy();
		}
		const text = JSON.stringify({ tools: r.result.tools, INSTRUCTIONS, SERVER_INFO }).toLowerCase();
		for (const banned of ['$three', 'solana', 'wallet', 'x402', 'crypto', 'token holder', 'pump.fun', 'usdc', '—', '–']) expect(text).not.toContain(banned);
	});
	it('answers notifications with nothing and unknown methods and tools with errors', async () => {
		expect(await dispatchTeams({ jsonrpc: '2.0', method: 'notifications/initialized' }, req, {})).toBeNull();
		expect((await dispatchTeams({ jsonrpc: '2.0', id: 3, method: 'nope' }, req, {})).error.code).toBe(-32601);
		expect((await call('transfer_funds', {})).rpcError.code).toBe(-32602);
		expect((await dispatchTeams({ jsonrpc: '1.0', id: 4, method: 'ping' }, req, {})).error.code).toBe(-32600);
	});
	it('every tool asks an anonymous caller to sign in, without doing any work', async () => {
		for (const name of TEAMS_TOOL_NAMES) {
			const r = await call(name, {}, null);
			expect(r.structuredContent.reason, name).toBe('sign_in_required');
			expect(r.content[0].text).toContain(`${TEAMS_PATH}?auth=oauth`);
		}
		expect(h.dailyCalls).toHaveLength(0);
	});
	it('the sign-in result sends people to a real page with per-client steps, not to the MCP URL', async () => {
		const r = await call('create_model', { prompt: 'a mug' }, null);
		const sc = r.structuredContent;
		expect(r.isError).toBe(true);
		expect(sc.sign_in_url).toBe(`https://three.ws${TEAMS_PATH}?connect`);
		expect(sc.sign_in_url).not.toContain('auth=oauth');
		expect(sc.api_keys_url).toBe('https://three.ws/dashboard/api');
		expect(sc.server_url).toBe(`https://three.ws${TEAMS_PATH}?auth=oauth`);
		expect(sc.sign_in_steps.grok_bot).toMatch(/Connect apps, pick three-ws-3d-studio and choose Sign in/);
		expect(sc.sign_in_steps.claude_code).toContain(`claude mcp add --transport http three-ws-3d-studio "https://three.ws${TEAMS_PATH}?auth=oauth"`);
		expect(sc.sign_in_steps.claude_code).toMatch(/\/mcp, pick three-ws-3d-studio and choose Authenticate/);
		expect(sc.sign_in_steps.other_clients).toContain('https://three.ws/dashboard/api');
		const text = r.content[0].text;
		expect(text).toContain(`https://three.ws${TEAMS_PATH}?connect`);
		expect(text).toContain('not a page to open in a browser');
		for (const banned of ['\u2014', '\u2013']) expect(text).not.toContain(banned);
		expect(INSTRUCTIONS).toContain('sign_in_url');
	});
	it('a read-only grant is pointed at the connect page too', async () => {
		const r = await call('create_model', { prompt: 'a mug' }, { userId: BOB.userId, source: 'oauth', scope: 'avatars:read' });
		expect(r.structuredContent.reason).toBe('insufficient_scope');
		expect(r.structuredContent.sign_in_url).toBe(`https://three.ws${TEAMS_PATH}?connect`);
		expect(r.content[0].text).toContain('Create and update avatars');
	});
	it('a read-only OAuth grant keeps the reads and is refused the writes', async () => {
		const readOnly = { userId: BOB.userId, source: 'oauth', scope: 'avatars:read' };
		expect((await call('create_model', { prompt: 'a mug' }, readOnly)).structuredContent.reason).toBe('insufficient_scope');
		h.listOwn.mockResolvedValue([]);
		expect((await call('list_my_models', {}, readOnly)).structuredContent.ok).toBe(true);
	});
	it('validates arguments against each schema', async () => {
		expect((await call('create_model', { prompt: 'a mug', price: 3 })).rpcError.message).toContain('invalid params for create_model');
		expect((await call('make_game_ready', { glb_url: GLB, poly_budget: 5 })).rpcError.code).toBe(-32602);
		expect((await call('make_poster', { glb_url: GLB, formats: ['billboard'] })).rpcError.code).toBe(-32602);
		expect((await call('rig_and_animate', { glb_url: GLB, motion: 'Wave!' })).rpcError.code).toBe(-32602);
		expect((await call('get_photo_upload_url', { content_type: 'image/svg+xml', size_bytes: 10 })).rpcError.code).toBe(-32602);
	});
});

// ── create_model and get_job ────────────────────────────────────────────────

const pending = (jobId = 't1.job-alice-1') => ({ content: [{ type: 'text', text: 'still rendering' }], structuredContent: { status: 'pending', job_id: jobId, progress: 0.2, eta_seconds: 40 } });
const done = (glb = 'https://three.ws/cdn/forge/u/model.glb') => ({ content: [{ type: 'text', text: 'done' }], structuredContent: { status: 'done', glb_url: glb } });

describe('create_model', () => {
	it('text: runs the free studio forge, seals the pending job to the workspace', async () => {
		h.forgeFree.mockResolvedValue(pending());
		const r = await call('create_model', { prompt: 'a ceramic coffee mug', quality: 'draft', idempotency_key: 'task-42' });
		expect(h.forgeFree).toHaveBeenCalledOnce();
		const [args, , , ctx] = h.forgeFree.mock.calls[0];
		expect(args).toEqual({ prompt: 'a ceramic coffee mug', tier: 'draft', idempotency_key: 'task-42' });
		expect(ctx).toMatchObject({ jobTool: 'get_job', caller: `acct:${ALICE.userId}`, account: ALICE, ws: workspaceId(ALICE) });
		expect(ctx.creatorAuth['x-forge-on-behalf-user']).toBe(ALICE.userId);
		expect(ctx.deadline - Date.now()).toBeLessThanOrEqual(40_000);
		expect(r.structuredContent.status).toBe('pending');
		expect(r.structuredContent.job_id).toMatch(/^tj1\./);
		expect(r.structuredContent.job_id).not.toContain('t1.job-alice-1');
		expect(openJob(r.structuredContent.job_id, workspaceId(ALICE))).toMatchObject({ ok: true, inner: 't1.job-alice-1' });
	});
	it('photos: requires photo_subject, guards each link, passes all views', async () => {
		expect((await call('create_model', { photo_urls: [GLB] })).structuredContent.reason).toBe('invalid_input');
		h.fromImages.mockResolvedValue(pending('t1.photo'));
		const photos = ['https://cdn.example.com/front.jpg', 'https://cdn.example.com/side.jpg', 'https://cdn.example.com/back.jpg'];
		const r = await call('create_model', { photo_urls: photos, photo_subject: 'product', prompt: 'a sneaker' });
		expect(h.fromImages).toHaveBeenCalledWith({ imageUrls: photos, prompt: 'a sneaker', tool: 'create_model' }, req, expect.any(Object));
		expect(r.structuredContent.status).toBe('pending');
	});
	it('refuses mixed or empty input and a sketch without a description', async () => {
		expect((await call('create_model', { photo_urls: [GLB], sketch_url: GLB, photo_subject: 'product' })).structuredContent.reason).toBe('invalid_input');
		expect((await call('create_model', {})).structuredContent.reason).toBe('invalid_input');
		expect((await call('create_model', { sketch_url: 'https://cdn.example.com/s.png' })).structuredContent.reason).toBe('invalid_input');
	});
	it('sketch: falls back to the description when the sketch engine is offline, and says so', async () => {
		h.fromImages.mockResolvedValue({ content: [{ type: 'text', text: 'Sketch-to-3D is not configured on this deployment.' }], structuredContent: { error: true, reason: 'not_configured' }, isError: true });
		h.forgeFree.mockResolvedValue(pending('t1.fallback'));
		const r = await call('create_model', { sketch_url: 'https://cdn.example.com/s.png', description: 'a desk lamp with a round base' });
		expect(h.fromImages.mock.calls[0][0]).toMatchObject({ path: 'sketch', prompt: 'a desk lamp with a round base' });
		expect(h.forgeFree.mock.calls[0][0]).toEqual({ prompt: 'a desk lamp with a round base' });
		expect(r.structuredContent.sketch_note).toMatch(/offline/);
		expect(r.content[0].text).toMatch(/^The sketch engine is offline today/);
	});
	it('sketch: when the description cannot be made either, it never claims a model was made', async () => {
		h.fromImages.mockResolvedValue({ content: [{ type: 'text', text: 'offline' }], structuredContent: { failure_code: 'not_configured' }, isError: true });
		h.forgeFree.mockResolvedValue({ content: [{ type: 'text', text: 'Could not generate the model.' }], structuredContent: { failure_code: 'provider_error' }, isError: true });
		const r = await call('create_model', { sketch_url: 'https://cdn.example.com/s.png', description: 'a desk lamp with a round base' });
		expect(r.isError).toBe(true);
		expect(r.content[0].text).not.toMatch(/was made/);
		expect(r.structuredContent.sketch_note).toBeUndefined();
	});
	it('a region no engine may serve is a final answer, not a retry', async () => {
		h.forgeFree.mockResolvedValue({ content: [{ type: 'text', text: 'Free 3D generation cannot run in your region right now: the only engine working today has a licence that excludes it. Trying again will not help until another engine is back. Nothing was charged. Tell the user this, and do not call this tool again for it.' }], structuredContent: { failure_code: 'no_engine_in_region' }, isError: true });
		const r = await call('create_model', { prompt: 'a mug' });
		expect(r.structuredContent).toMatchObject({ ok: false, reason: 'no_engine_in_region', retryable: false });
		expect(r.structuredContent.message).toMatch(/cannot run in your region/);
		expect(r.structuredContent.next).toMatch(/Do not repeat/);
	});
	it('a wait of hours is given to the user, not turned into "once more in a minute"', async () => {
		const text = "Today's free 3D generation time is used up. It comes back in about 3 hours. Nothing was started or charged.";
		h.forgeFree.mockResolvedValue({ content: [{ type: 'text', text }], structuredContent: { failure_code: 'busy', retry_after: 11520 }, isError: true });
		const r = await call('create_model', { prompt: 'a mug' });
		expect(r.structuredContent).toMatchObject({ ok: false, reason: 'busy', retry_after: 11520 });
		expect(r.structuredContent.message).toMatch(/used up/);
		expect(r.structuredContent.next).toMatch(/about 3 hours/);
		expect(r.structuredContent.next).toMatch(/not before/);
		expect(r.structuredContent.next).not.toMatch(/in a minute|place in line/);
	});
	it('busy queue: tells the bot to repeat the same call after retry_after', async () => {
		h.forgeFree.mockResolvedValue({ content: [{ type: 'text', text: 'This generation is number 1 in line for the image step.' }], structuredContent: { status: 'failed', reason: 'busy', retry_after: 15 }, isError: true });
		const r = await call('create_model', { prompt: 'a mug' });
		expect(r.structuredContent).toMatchObject({ ok: false, reason: 'busy', retryable: true, retry_after: 15 });
		expect(r.structuredContent.next).toMatch(/same arguments/);
	});
});

describe('get_job', () => {
	it('done: returns links, stats, a preview image, a turntable and the AR link', async () => {
		h.getJob.mockResolvedValue(done());
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.x', kind: 'model', extra: { t: 'Mug' } });
		// A wide budget: on a loaded machine the default 40 s budget can skip the
		// turntable on purpose (tested below), which is not what this test pins.
		const r = await call('get_job', { job_id: handle }, ALICE, { budgetMs: 600_000 });
		expect(h.getJob.mock.calls[0][0]).toEqual({ job_id: 't1.x' });
		const sc = r.structuredContent;
		expect(sc).toMatchObject({ ok: true, status: 'done', glb_url: 'https://three.ws/cdn/forge/u/model.glb' });
		expect(sc.ar_url).toContain('/api/ar?src=');
		expect(sc.viewer_url).toContain('/viewer?src=');
		// No file links while the turntable renders: they come from its job.
		expect(sc.turntable_status).toBe('rendering');
		expect(sc.turntable_gif_url).toBeNull();
		expect(sc.turntable_mp4_url).toBeNull();
		expect(openJob(sc.turntable_job_id, workspaceId(ALICE))).toMatchObject({ ok: true, kind: 'turntable' });
		expect(sc.stats.triangles).toBe(5626);
		expect(r.content.find((c) => c.type === 'image')).toMatchObject({ mimeType: 'image/png', data: Buffer.from('PNGDATA').toString('base64') });
	});
	it('done: passes on that the drawing was built as a picture', async () => {
		const note = 'The sketch engine is not available, so your drawing was built as a picture.';
		const made = done();
		h.getJob.mockResolvedValue({ ...made, structuredContent: { ...made.structuredContent, note } });
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.sketch', kind: 'model', extra: { t: 'Lamp' } });
		const r = await call('get_job', { job_id: handle }, ALICE, { budgetMs: 600_000 });
		expect(r.content[0].text).toContain(note);
		expect(r.structuredContent.note).toBe(note);
	});
	it('the turntable renders in the background and get_job reports it pending, then done at the URLs given up front', async () => {
		const stored = new Map();
		h.head.mockImplementation(async (key) => (stored.has(key) ? { ContentLength: stored.get(key) } : null));
		h.put.mockImplementation(async ({ key, body }) => {
			stored.set(key, body.length);
		});
		let release;
		const gate = new Promise((r) => (release = r));
		h.gif.mockImplementation(async () => {
			await gate;
			return Buffer.from('GIF89a');
		});
		const r = await call('make_turntable', { glb_url: GLB, aspect: 'portrait', seconds: 3 }, ALICE, { budgetMs: 600_000 });
		expect(r.structuredContent).toMatchObject({ status: 'pending', aspect: 'portrait', width: 720, height: 1280, seconds: 3 });
		const handle = r.structuredContent.job_id;
		expect(r.structuredContent.gif_url).toBeUndefined();
		expect(r.structuredContent.mp4_url).toBeUndefined();
		const plan = outputs.turntablePlan({ ws: workspaceId(ALICE), glbUrl: GLB, aspect: 'portrait', seconds: 3 });
		expect((await call('get_job', { job_id: handle })).structuredContent.status).toBe('pending');
		release();
		// Background turntables share one slot, so earlier tests' renders may run first.
		for (let i = 0; i < 2400 && !stored.has(plan.gifKey); i += 1) await new Promise((res) => setTimeout(res, 50));
		const done2 = await call('get_job', { job_id: handle });
		expect(done2.structuredContent).toMatchObject({ status: 'done', gif_url: plan.gifUrl });
		if (existsSync('/usr/bin/ffmpeg')) expect(done2.structuredContent.mp4_url).toBe(plan.mp4Url);
		expect(await call('get_job', { job_id: handle }, BOB)).toMatchObject({ structuredContent: { reason: 'forbidden' } });
	}, 180_000);
	it('workspace isolation: one workspace cannot read another\'s job', async () => {
		h.forgeFree.mockResolvedValue(pending('t1.alice-secret'));
		const created = await call('create_model', { prompt: 'a prototype housing' }, ALICE);
		const stolen = await call('get_job', { job_id: created.structuredContent.job_id }, BOB);
		expect(stolen.structuredContent).toMatchObject({ ok: false, reason: 'forbidden' });
		expect(h.getJob).not.toHaveBeenCalled();
		const raw = await call('get_job', { job_id: 't1.alice-secret' }, BOB);
		expect(raw.structuredContent.reason).toBe('unknown_job');
	});
	it('pending stays pending with the same handle', async () => {
		h.getJob.mockResolvedValue(pending());
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.x', kind: 'model' });
		const r = await call('get_job', { job_id: handle });
		expect(r.structuredContent).toMatchObject({ status: 'pending', job_id: handle });
	});
	it('a photo job deletes the uploaded photo and replaces the preview copy once done', async () => {
		const photo = `https://three.ws/cdn/${uploadPrefixFor(ALICE.userId)}abc.jpg`;
		const someoneElse = `https://three.ws/cdn/${uploadPrefixFor(BOB.userId)}def.jpg`;
		h.getJob.mockResolvedValue(done());
		h.sql.mockImplementation(async (strings) => (String(strings[0]).includes('select') ? [{ id: 'c1', client_key: 'abcdef123456ffff', preview_key: 'forge/abcdef123456/c1.jpg' }] : []));
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.p', kind: 'model', extra: { p: [photo, someoneElse] } });
		const r = await call('get_job', { job_id: handle });
		expect(r.structuredContent.privacy).toMatchObject({ uploads_deleted: 1, preview_replaced: true });
		const deleted = h.del.mock.calls.map((c) => c[0]);
		expect(deleted).toContain(`${uploadPrefixFor(ALICE.userId)}abc.jpg`);
		expect(deleted).toContain('forge/abcdef123456/c1.jpg');
		expect(deleted).not.toContain(`${uploadPrefixFor(BOB.userId)}def.jpg`);
	});
	it('a photo passed as a third-party link still gets its preview copy replaced, and nothing of the third party is deleted', async () => {
		h.fromImages.mockResolvedValue(pending('t1.ext'));
		const created = await call('create_model', { photo_urls: ['https://cdn.example.com/shoe.jpg'], photo_subject: 'product' });
		const opened = openJob(created.structuredContent.job_id, workspaceId(ALICE));
		expect(opened.extra).toMatchObject({ ph: 1, p: [] });
		h.getJob.mockResolvedValue(done());
		h.sql.mockImplementation(async (strings) => (String(strings[0]).includes('select') ? [{ id: 'c2', client_key: 'abcdef123456ffff', preview_key: 'forge/abcdef123456/c2.webp' }] : []));
		const r = await call('get_job', { job_id: created.structuredContent.job_id }, ALICE, { budgetMs: 600_000 });
		expect(r.structuredContent.privacy).toMatchObject({ uploads_deleted: 0, preview_replaced: true });
		expect(h.del.mock.calls.map((c) => c[0])).toEqual(['forge/abcdef123456/c2.webp']);
	});
	it('refuses a handle it did not issue', async () => {
		expect((await call('get_job', { job_id: 'tj1.bogus.sig' })).structuredContent.reason).toBe('unknown_job');
	});
});

// ── privacy helpers ─────────────────────────────────────────────────────────

describe('photo clean-up', () => {
	it('only ever touches this account\'s own upload prefix', () => {
		const mine = `https://three.ws/cdn/${uploadPrefixFor(ALICE.userId)}a.jpg`;
		expect(ownUploadKeys([mine, 'https://cdn.example.com/a.jpg', `https://three.ws/cdn/${uploadPrefixFor(BOB.userId)}b.jpg`, `https://three.ws/cdn/${uploadPrefixFor(ALICE.userId)}../x/a.jpg`], ALICE.userId)).toEqual([`${uploadPrefixFor(ALICE.userId)}a.jpg`]);
	});
	it('reports storage errors instead of failing the job', async () => {
		const out = await forgetPhotos(
			{ userId: ALICE.userId, ws: 'w', photoUrls: [`https://three.ws/cdn/${uploadPrefixFor(ALICE.userId)}a.jpg`] },
			{ deleteObject: async () => { throw new Error('bucket down'); }, sql: async () => [] },
		);
		expect(out.uploads_deleted).toBe(0);
		// Counted, and the storage SDK's own message stays in the server log.
		expect(out.errors).toBe(1);
	});
});

// ── edit, restyle ───────────────────────────────────────────────────────────

describe('edit_model and restyle_model', () => {
	it('edit runs refine_model with the instruction and keeps the lineage for get_job', async () => {
		h.refine.mockResolvedValue({ content: [{ type: 'text', text: 'pending' }], structuredContent: { status: 'pending', job_id: 't1.ref', refine: { lineage: [{ v: 1 }], instruction: 'red' } } });
		const r = await call('edit_model', { glb_url: GLB, instruction: 'make the lid red', previous_prompt: 'a water bottle' });
		expect(h.refine.mock.calls[0][0]).toEqual({ glb_url: GLB, instruction: 'make the lid red', parent_prompt: 'a water bottle' });
		const opened = openJob(r.structuredContent.job_id, workspaceId(ALICE));
		expect(opened.extra.r).toEqual({ lineage: [{ v: 1 }], instruction: 'red' });
		h.getJob.mockResolvedValue(pending());
		await call('get_job', { job_id: r.structuredContent.job_id });
		expect(h.getJob.mock.calls[0][0]).toEqual({ job_id: 't1.ref', refine: { lineage: [{ v: 1 }], instruction: 'red' } });
	});
	it('edit refuses a policy-breaking instruction', async () => {
		expect((await call('edit_model', { glb_url: GLB, instruction: 'add the Nike logo' })).structuredContent.reason).toBe('content_policy');
		expect(h.refine).not.toHaveBeenCalled();
	});
	it('low_poly decimates in-process through forge-remesh with the creator credential', async () => {
		mockFetch([['/api/forge-remesh', { body: { result_url: 'https://three.ws/cdn/forge/optimized/a.glb', before: { triangles: 5626 }, after: { triangles: 469 } } }]]);
		const r = await call('restyle_model', { glb_url: GLB, style: 'low_poly' });
		const [, init] = fetchMock.mock.calls[0];
		expect(JSON.parse(init.body)).toMatchObject({ mesh_url: GLB, remesh_mode: 'triangle', operation: 'simplify', target_faces: 469 });
		expect(init.headers['x-forge-on-behalf-user']).toBe(ALICE.userId);
		expect(r.structuredContent).toMatchObject({ status: 'done', style: 'low_poly', glb_url: 'https://three.ws/cdn/forge/optimized/a.glb' });
	});
	it('a geometric style says plainly when its worker is offline', async () => {
		mockFetch([['/api/forge-stylize', { status: 503, body: { error: 'unconfigured', message: 'Stylization is not configured.' } }]]);
		const r = await call('restyle_model', { glb_url: GLB, style: 'voxel' });
		expect(r.structuredContent).toMatchObject({ ok: false, reason: 'lane_unavailable' });
	});
	it('a look style re-makes the model through refine_model', async () => {
		h.refine.mockResolvedValue(pending('t1.clay'));
		await call('restyle_model', { glb_url: GLB, style: 'clay' });
		expect(h.refine.mock.calls[0][0].instruction).toMatch(/^Restyle it as a handmade clay sculpture/);
		expect((await call('restyle_model', { glb_url: GLB, style: 'custom' })).structuredContent.reason).toBe('invalid_input');
	});
});

// ── game-ready, printable ───────────────────────────────────────────────────

describe('make_game_ready', () => {
	it('makes three levels of detail at 100, 50 and 25 percent with import notes', async () => {
		const targets = [];
		mockFetch([['/api/forge-remesh', (u, init) => {
			const b = JSON.parse(init.body);
			targets.push(b.target_faces);
			return { body: { result_url: `https://three.ws/cdn/forge/optimized/${b.target_faces}.glb`, before: { triangles: 40000, bytes: 4_000_000 }, after: { triangles: b.target_faces, bytes: b.target_faces * 50 } } };
		}]]);
		const r = await call('make_game_ready', { glb_url: GLB, engine: 'godot', poly_budget: 8000, texture_size: 512 });
		expect(targets).toEqual([8000, 4000, 2000]);
		const sc = r.structuredContent;
		expect(sc.lods.map((l) => l.triangles)).toEqual([8000, 4000, 2000]);
		expect(sc.before.triangles).toBe(40000);
		expect(sc.import_notes).toBe(ENGINE_NOTES.godot);
		expect(JSON.parse(fetchMock.mock.calls[0][1].body).texture_size).toBe(512);
	});
	it('reports a failing optimizer instead of a partial success', async () => {
		mockFetch([['/api/forge-remesh', { status: 429, body: { message: 'busy', retry_after: 20 } }]]);
		expect((await call('make_game_ready', { glb_url: GLB })).structuredContent).toMatchObject({ reason: 'busy', retry_after: 20 });
	});
	it('has import notes for each engine', () => {
		expect(Object.keys(ENGINE_NOTES)).toEqual(['unity', 'unreal', 'godot', 'threejs']);
		expect(ENGINE_NOTES.unity).toMatch(/glTFast/);
		expect(ENGINE_NOTES.unreal).toMatch(/Interchange/);
		expect(ENGINE_NOTES.threejs).toMatch(/THREE\.LOD/);
	});
});

describe('make_printable', () => {
	it('prepares a watertight STL at the requested height and reports printability', async () => {
		mockFetch([['/api/print/prepare', (u, init) => ({ body: { assets: { stl: 'https://three.ws/cdn/print/prepared/x/model.stl', threemf: 'https://three.ws/cdn/print/prepared/x/model.3mf', glb: 'https://three.ws/cdn/print/prepared/x/model.glb', bytes: { stl: 10 } }, after: { score: 86, watertight: true, volume_cm3: 41.2 }, repair: { strategy: 'topology' }, sent: JSON.parse(init.body) } })]]);
		const r = await call('make_printable', { glb_url: GLB, height_mm: 120 });
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ glbUrl: GLB, targetHeightMm: 120 });
		expect(r.structuredContent).toMatchObject({ status: 'done', height_mm: 120, stl_url: expect.stringMatching(/model\.stl$/), report: { watertight: true, score: 86 } });
	});
	it('passes on a model that cannot be closed, with the reason', async () => {
		mockFetch([['/api/print/prepare', { status: 422, body: { error: 'zero_thickness', message: 'This model has no thickness.' } }]]);
		expect((await call('make_printable', { glb_url: GLB })).structuredContent).toMatchObject({ ok: false, reason: 'zero_thickness' });
	});
	it('refuses a weapon title for print even in a prop context', async () => {
		expect((await call('make_printable', { glb_url: GLB, title: 'toy gun' })).structuredContent.reason).toBe('content_policy');
	});
});

// ── rig and animate ─────────────────────────────────────────────────────────

describe('rig_and_animate', () => {
	beforeEach(() => {
		h.manifest.mockResolvedValue([{ name: 'wave', label: 'Wave', url: '/animations/clips/wave.json' }]);
		h.clip.mockResolvedValue({ tracks: [] });
		h.fetchModel.mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]) });
	});
	it('bakes a library motion into a model that already has a skeleton', async () => {
		h.stats.mockResolvedValue({ skins: 1, joints: 52 });
		h.apply.mockResolvedValue({ structuredContent: { ok: true, glb_base64: Buffer.from('GLBDATA').toString('base64'), bones_matched: 50, bones_total: 52, coverage: 0.96 } });
		const r = await call('rig_and_animate', { glb_url: GLB, motion: 'wave' });
		expect(h.rigMesh).not.toHaveBeenCalled();
		expect(h.apply.mock.calls[0][0]).toMatchObject({ format: 'glb', presets: [{ def: { name: 'wave' } }] });
		expect(h.put.mock.calls[0][0]).toMatchObject({ contentType: 'model/gltf-binary' });
		expect(r.structuredContent).toMatchObject({ status: 'done', motion: 'wave', bones_matched: 50 });
	});
	it('names the library when the motion does not exist', async () => {
		h.stats.mockResolvedValue({ skins: 1, joints: 52 });
		expect((await call('rig_and_animate', { glb_url: GLB, motion: 'moonwalk-spin' })).structuredContent.reason).toBe('invalid_input');
	});
	it('auto-rigs a static model and says plainly when rigging is offline', async () => {
		h.rigMesh.mockResolvedValue({ content: [{ type: 'text', text: 'Auto-rig is switched off on this deployment.' }], structuredContent: { error: true }, isError: true });
		const r = await call('rig_and_animate', { glb_url: GLB, motion: 'wave' });
		expect(h.rigMesh).toHaveBeenCalledOnce();
		expect(r.structuredContent).toMatchObject({ ok: false, reason: 'lane_unavailable' });
	});
	it('a pending rig carries the motion to get_job, which bakes it when the rig lands', async () => {
		h.rigMesh.mockResolvedValue(pending('t1.rig'));
		const r = await call('rig_and_animate', { glb_url: GLB, motion: 'wave' });
		expect(openJob(r.structuredContent.job_id, workspaceId(ALICE))).toMatchObject({ kind: 'rig', extra: { m: 'wave' } });
		h.getJob.mockResolvedValue(done('https://three.ws/cdn/forge/rigged.glb'));
		h.apply.mockResolvedValue({ structuredContent: { ok: true, glb_base64: Buffer.from('G').toString('base64'), bones_matched: 40, bones_total: 52 } });
		const out = await call('get_job', { job_id: r.structuredContent.job_id });
		expect(out.structuredContent).toMatchObject({ status: 'done', motion: 'wave' });
	});
	it('reads the production rig failure (failure_code not_configured) as an offline lane', async () => {
		h.rigMesh.mockResolvedValue({ content: [{ type: 'text', text: 'This capability is temporarily unavailable. Please try again later.' }], structuredContent: { error: true, message: 'This capability is temporarily unavailable. Please try again later.', failure_code: 'not_configured' }, isError: true });
		expect((await call('rig_and_animate', { glb_url: GLB })).structuredContent.reason).toBe('lane_unavailable');
	});
	it('motion from video is refused honestly while that worker is offline', async () => {
		expect((await call('rig_and_animate', { glb_url: GLB, motion_video_url: 'https://cdn.example.com/v.mp4' })).structuredContent.reason).toBe('lane_unavailable');
	});
});

// ── posters, turntables, AR, list, upload ───────────────────────────────────

describe('marketing outputs', () => {
	it('renders the default poster set at each channel size and stores PNGs under the workspace', async () => {
		const r = await call('make_poster', { glb_url: GLB });
		const sizes = h.png.mock.calls.map((c) => `${c[0].width}x${c[0].height}`);
		expect(sizes).toEqual(['1200x675', '1600x900', '1080x1080', '2000x2000']);
		expect(h.png.mock.calls[3][0].background).toBe('#ffffff');
		expect(h.png.mock.calls[3][0].supersample).toBe(1);
		const ws = workspaceId(ALICE);
		for (const [{ key, contentType }] of h.put.mock.calls) {
			expect(key.startsWith(`studio/teams/${ws}/posters/`)).toBe(true);
			expect(contentType).toBe('image/png');
		}
		expect(r.structuredContent.posters).toHaveLength(4);
	});
	it('returns an already-rendered poster without rendering again', async () => {
		h.head.mockResolvedValue({ ContentLength: 1234 });
		const r = await call('make_poster', { glb_url: GLB, formats: ['story'] });
		expect(h.png).not.toHaveBeenCalled();
		expect(r.structuredContent.posters[0]).toMatchObject({ format: 'story', width: 1080, height: 1920, bytes: 1234 });
	});
	it('a binary that cannot start fails the turntable fast instead of hanging', async () => {
		await expect(outputs.makeTurntable({ ws: 'w', glbUrl: GLB, aspect: 'landscape', seconds: 3, bin: '/nonexistent/ffmpeg' })).rejects.toThrow(/could not start|exited/);
	});
	it.runIf(existsSync('/usr/bin/ffmpeg'))('encodes a real H.264 MP4 from chunked frames that continue one seamless turn', async () => {
		const calls = [];
		// Other tests leave background turntables rendering; only this model's
		// frames count here.
		const ENCODE_GLB = 'https://assets.example.com/models/encode-test.glb';
		h.frames.mockImplementation(async (o) => {
			if (o.glbUrl === ENCODE_GLB) calls.push({ yaw: o.yaw, spin: o.spin, frames: o.frames, startTime: o.startTime, minSpin: o.minSpin });
			return Array.from({ length: o.frames }, (_, i) => {
				const data = new Uint8Array(o.width * o.height * 4).fill(40 + ((calls.length * 12 + i) % 200));
				return { width: o.width, height: o.height, data };
			});
		});
		const out = await outputs.makeTurntable({ ws: 'w', glbUrl: ENCODE_GLB, aspect: 'square', seconds: 3, bin: '/usr/bin/ffmpeg' });
		expect(calls.reduce((n, c) => n + c.frames, 0)).toBe(72);
		for (let i = 1; i < calls.length; i += 1) {
			expect(calls[i].yaw).toBeCloseTo(calls[i - 1].yaw + calls[i - 1].spin, 6);
			expect(calls[i].startTime).toBeCloseTo(calls[i - 1].startTime + calls[i - 1].frames / 24, 6);
		}
		expect(calls.at(-1).yaw + calls.at(-1).spin).toBeCloseTo(26 + 360, 6);
		// Each chunk turns exactly its share (the renderer would otherwise floor a
		// clip-less chunk at a full turn).
		expect(calls.every((c) => c.minSpin === 0 && c.spin < 360)).toBe(true);
		const mp4 = h.put.mock.calls.find(([o]) => o.contentType === 'video/mp4' && o.key.includes(out.mp4.url.split('/').pop().replace('.mp4', '')))[0];
		expect(mp4.body.subarray(4, 8).toString('latin1')).toBe('ftyp');
		expect(out).toMatchObject({ seconds: 3, fps: 24, frames: 72, width: 720, height: 720 });
		expect(out.mp4.url).toMatch(/\.mp4$/);
	}, 180_000);
	it('without ffmpeg the turntable is a GIF and says why', async () => {
		const out = await outputs.makeTurntable({ ws: 'w', glbUrl: GLB, bin: null });
		expect(out.mp4).toBeNull();
		expect(out.gif.url).toMatch(/\.gif$/);
		expect(out.mp4_unavailable_reason).toMatch(/ffmpeg/);
	});
	it('ar_link gives one device-aware link and a product-page snippet', async () => {
		const r = await call('ar_link', { glb_url: GLB, title: 'Desk lamp' });
		expect(r.structuredContent.ar_url).toBe(`https://three.ws/api/ar?src=${encodeURIComponent(GLB)}&title=Desk%20lamp`);
		expect(r.structuredContent.product_page_embed).toContain('ar-modes="webxr scene-viewer quick-look"');
		expect(h.dailyCalls).toHaveLength(0);
	});
	it('list_my_models reads only the caller\'s account', async () => {
		h.listOwn.mockResolvedValue([{ id: 'c1', title: 'Mug', created_at: new Date('2026-12-18T00:00:00Z'), glb_url: 'https://three.ws/cdn/forge/m.glb', web_glb_url: null, visibility: 'unlisted' }]);
		const r = await call('list_my_models', { limit: 5 }, BOB);
		expect(h.listOwn).toHaveBeenCalledWith({ userId: BOB.userId, limit: 5 });
		expect(r.structuredContent.models[0]).toMatchObject({ id: 'c1', title: 'Mug', visibility: 'unlisted', created_at: '2026-12-18T00:00:00.000Z' });
	});
	it('get_photo_upload_url presigns through forge-upload as the workspace and explains the PUT', async () => {
		mockFetch([['/api/forge-upload', { body: { upload_url: 'https://bucket.example.com/put?sig=1', method: 'PUT', headers: { 'content-type': 'image/jpeg' }, public_url: 'https://three.ws/cdn/forge/uploads/x/y.jpg', expires_in: 300 } }]]);
		const r = await call('get_photo_upload_url', { content_type: 'image/jpeg', size_bytes: 2048 });
		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ content_type: 'image/jpeg', size_bytes: 2048 });
		expect(r.structuredContent).toMatchObject({ public_url: 'https://three.ws/cdn/forge/uploads/x/y.jpg', method: 'PUT' });
		expect(r.content[0].text).toContain("curl -X PUT -H 'content-type: image/jpeg'");
	});
});

// ── readStudio ──────────────────────────────────────────────────────────────

describe('readStudio', () => {
	it('reads both field spellings the studio uses', () => {
		expect(readStudio({ structuredContent: { glbUrl: 'g' } })).toMatchObject({ status: 'done', glbUrl: 'g' });
		expect(readStudio({ structuredContent: { jobId: 'j', status: 'pending' } })).toMatchObject({ status: 'pending', jobId: 'j' });
		expect(readStudio({ isError: true, content: [{ type: 'text', text: 'no' }] })).toMatchObject({ status: 'failed', text: 'no' });
	});
});

// ── HTTP transport ──────────────────────────────────────────────────────────

function fakeRes() {
	const headers = {};
	return {
		statusCode: 200,
		headers,
		body: '',
		setHeader(k, v) {
			headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return headers[k.toLowerCase()];
		},
		removeHeader(k) {
			delete headers[k.toLowerCase()];
		},
		end(b) {
			this.body = b ?? '';
			this.ended = true;
		},
		writableEnded: false,
	};
}
function fakeReq(method, body, url = TEAMS_PATH) {
	const text = body === undefined ? '' : JSON.stringify(body);
	return {
		method,
		url,
		headers: { 'content-type': 'application/json', host: 'three.ws', origin: 'https://grok.com' },
		body: body === undefined ? undefined : body,
		[Symbol.asyncIterator]: async function* () {
			if (text) yield Buffer.from(text);
		},
		on() {},
	};
}

describe('HTTP handler', () => {
	const handler = teamsHandler({ signedInAccount: async () => ({ account: null }), skipTracking: true });
	it('answers GET with 405', async () => {
		const res = fakeRes();
		await handler(fakeReq('GET'), res);
		expect(res.statusCode).toBe(405);
		expect(res.headers.allow).toBe('POST, OPTIONS');
	});
	const getWith = (accept, url) => {
		const r = fakeReq('GET', undefined, url);
		if (accept !== undefined) r.headers.accept = accept;
		return r;
	};
	it('keeps the 405 JSON for MCP clients: SSE GETs, */* and no Accept, on both URLs, and HEAD', async () => {
		const cases = [
			['text/event-stream', TEAMS_PATH],
			['application/json, text/event-stream', TEAMS_PATH],
			['text/event-stream', `${TEAMS_PATH}?auth=oauth`],
			['*/*', TEAMS_PATH],
			['*/*', `${TEAMS_PATH}?auth=oauth`],
			[undefined, TEAMS_PATH],
			['application/json', TEAMS_PATH],
			// an SSE request is never the page, even with ?connect or text/html listed
			['text/event-stream', `${TEAMS_PATH}?connect`],
			['text/html, text/event-stream', TEAMS_PATH],
		];
		for (const [accept, url] of cases) {
			const res = fakeRes();
			await handler(getWith(accept, url), res);
			expect(res.statusCode, `${accept} ${url}`).toBe(405);
			expect(res.headers.allow).toBe('POST, OPTIONS');
			expect(JSON.parse(res.body)).toEqual({ error: 'method_not_allowed', error_description: 'POST JSON-RPC to this MCP endpoint' });
		}
		const head = fakeReq('HEAD');
		head.headers.accept = 'text/html';
		const res = fakeRes();
		await handler(head, res);
		expect(res.statusCode).toBe(405);
	});
	it('shows a browser the How to connect page instead of the 405, on the plain and ?auth=oauth URLs', async () => {
		const browser = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';
		for (const [accept, url] of [[browser, TEAMS_PATH], [browser, `${TEAMS_PATH}?auth=oauth`], ['*/*', `${TEAMS_PATH}?connect`], [undefined, `${TEAMS_PATH}?connect`]]) {
			const res = fakeRes();
			await handler(getWith(accept, url), res);
			expect(res.statusCode, `${accept} ${url}`).toBe(200);
			expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
			expect(res.headers['content-security-policy']).toContain("default-src 'none'");
			expect(res.body).toContain('<title>Connect three.ws 3D Studio</title>');
			expect(res.body).toContain('Connect apps');
			expect(res.body).toContain('Sign in');
			expect(res.body).toContain('/mcp');
			expect(res.body).toContain('Authenticate');
			expect(res.body).toContain(`https://three.ws${TEAMS_PATH}?auth=oauth`);
			expect(res.body).toContain('https://three.ws/dashboard/api');
			expect(res.body).not.toContain('<script');
		}
	});
	it('issues a session id on initialize and answers JSON', async () => {
		const res = fakeRes();
		await handler(fakeReq('POST', { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }), res);
		expect(res.statusCode).toBe(200);
		expect(res.headers['mcp-session-id']).toMatch(/^tms_/);
		expect(JSON.parse(res.body).result.serverInfo.name).toBe('three-ws-3d-studio-teams');
	});
	it('refuses an oversized batch', async () => {
		const res = fakeRes();
		await handler(fakeReq('POST', Array.from({ length: 17 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'ping' }))), res);
		expect(res.statusCode).toBe(400);
	});
	it('keys the transport cap on the workspace once signed in, and on the IP only for anonymous discovery', async () => {
		const keys = [];
		const signedIn = teamsHandler({ signedInAccount: async (r) => ({ account: r.headers.authorization ? ALICE : null }), transportCap: async (k) => (keys.push(k), { success: true }), accountCap: async () => ({ success: true }), skipTracking: true });
		const withKey = fakeReq('POST', { jsonrpc: '2.0', id: 1, method: 'ping' });
		withKey.headers.authorization = 'Bearer k';
		await signedIn(withKey, fakeRes());
		await signedIn(fakeReq('POST', { jsonrpc: '2.0', id: 1, method: 'ping' }), fakeRes());
		expect(keys).toEqual([`acct:${ALICE.userId}`, '203.0.113.9']);
	});
	it('a failed turntable render is reported once, then renders again on the next call', async () => {
		const FAIL_GLB = 'https://assets.example.com/models/fails-once.glb';
		let blewUp = false;
		h.gif.mockImplementation(async (o) => {
			if (o.glbUrl === FAIL_GLB && !blewUp) {
				blewUp = true;
				throw new Error('decoder blew up');
			}
			return Buffer.from('GIF89a');
		});
		const r1 = await call('make_turntable', { glb_url: FAIL_GLB }, ALICE, { budgetMs: 600_000 });
		expect(r1.structuredContent.status).toBe('pending');
		let failed = false;
		for (let i = 0; i < 2400 && !failed; i += 1) {
			const g = await call('get_job', { job_id: r1.structuredContent.job_id });
			failed = g.structuredContent.reason === 'render_failed';
			if (!failed) await new Promise((res) => setTimeout(res, 50));
		}
		expect(failed).toBe(true);
		const r2 = await call('make_turntable', { glb_url: FAIL_GLB }, ALICE, { budgetMs: 600_000 });
		expect(r2.structuredContent.status).toBe('pending');
	}, 180_000);
	it('stops when sign-in refused the request (the 401 challenge was already sent)', async () => {
		const refused = teamsHandler({ signedInAccount: async (r, res) => { res.statusCode = 401; res.end('{}'); return { refused: true }; }, skipTracking: true });
		const res = fakeRes();
		await refused(fakeReq('POST', { jsonrpc: '2.0', id: 1, method: 'initialize' }, `${TEAMS_PATH}?auth=oauth`), res);
		expect(res.statusCode).toBe(401);
	});
});

// ── review fixes (2026-12-19) ───────────────────────────────────────────────

describe('allowance refunds and buckets', () => {
	const busy = () => ({ content: [{ type: 'text', text: 'This generation is number 2 in line for the image step.' }], structuredContent: { status: 'failed', reason: 'busy', retry_after: 20 }, isError: true });
	it('a call that did no work gets its units back; one that started work keeps the charge', async () => {
		const ws = workspaceId(ALICE);
		h.forgeFree.mockResolvedValue(busy());
		await call('create_model', { prompt: 'a ceramic mug' });
		expect(h.refunds).toEqual([{ bucket: 'model', key: ws }, { bucket: 'platform_model', key: 'all' }]);
		expect(h.daily.get(`model:${ws}`)).toBe(0);
		h.refunds.length = 0;
		await call('create_model', { photo_urls: ['https://cdn.example.com/a.jpg'], sketch_url: 'https://cdn.example.com/b.png', description: 'a lamp' });
		await call('create_model', { photo_urls: ['https://cdn.example.com/a.jpg'] });
		expect(h.refunds.filter((r) => r.bucket === 'model')).toHaveLength(2);
		h.refunds.length = 0;
		h.forgeFree.mockResolvedValue(pending());
		await call('create_model', { prompt: 'a ceramic mug' });
		expect(h.refunds).toEqual([]);
		expect(h.daily.get(`model:${ws}`)).toBe(1);
	});
	it('an offline lane and a refused URL refund the output unit', async () => {
		mockFetch([['/api/forge-stylize', { status: 503, body: { error: 'unconfigured', message: 'Stylization is not configured.' } }]]);
		await call('restyle_model', { glb_url: GLB, style: 'voxel' });
		await call('make_poster', { glb_url: 'https://metadata.example.com/x.glb' });
		expect(h.refunds.map((r) => r.bucket)).toEqual(['output', 'output']);
	});
	it('the platform breaker refunds both units it took', async () => {
		h.globalOk = false;
		await call('create_model', { prompt: 'a ceramic mug' });
		expect(h.refunds.map((r) => r.bucket).sort()).toEqual(['model', 'platform_model']);
	});
	it('geometric restyles spend an output, looks spend a model', () => {
		for (const s of ['low_poly', 'voxel', 'brick', 'voronoi']) expect(bucketFor('restyle_model', { style: s })).toBe('output');
		for (const s of ['clay', 'toon', 'custom']) expect(bucketFor('restyle_model', { style: s })).toBe('model');
		expect(bucketFor('get_job', {})).toBeNull();
	});
	it('a photo larger than forge-upload accepts is refused by the schema before it spends anything', async () => {
		expect(MAX_UPLOAD_BYTES).toBe(8 * 1024 * 1024);
		const r = await call('get_photo_upload_url', { content_type: 'image/jpeg', size_bytes: MAX_UPLOAD_BYTES + 1 });
		expect(r.rpcError?.code).toBe(-32602);
		expect(h.dailyCalls).toHaveLength(0);
	});
});

describe('busy generator and photos', () => {
	it('a busy create keeps the uploaded photos, since the bot is told to repeat with them', async () => {
		const photo = `https://three.ws/cdn/${uploadPrefixFor(ALICE.userId)}keep.jpg`;
		h.fromImages.mockResolvedValue({ content: [{ type: 'text', text: 'The image step is saturated.' }], structuredContent: { status: 'failed', reason: 'busy' }, isError: true });
		const r = await call('create_model', { photo_urls: [photo], photo_subject: 'product' });
		expect(r.structuredContent.reason).toBe('busy');
		expect(h.del).not.toHaveBeenCalled();
	});
	it('a busy answer on get_job tells the bot to repeat the original request, not to poll', async () => {
		const photo = `https://three.ws/cdn/${uploadPrefixFor(ALICE.userId)}keep2.jpg`;
		h.getJob.mockResolvedValue({ content: [{ type: 'text', text: 'Waiting in line for the image step.' }], structuredContent: { status: 'failed', reason: 'busy', retry_after: 30 }, isError: true });
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.q', kind: 'model', extra: { p: [photo], ph: 1 } });
		const r = await call('get_job', { job_id: handle });
		expect(r.structuredContent).toMatchObject({ reason: 'busy', retry_after: 30 });
		expect(r.structuredContent.next).toMatch(/Repeat the request that started this job/);
		expect(h.del).not.toHaveBeenCalled();
	});
	it('a failed (retryable) photo job keeps the photo for the retry it asks for; the sweep deletes it later', async () => {
		const photo = `https://three.ws/cdn/${uploadPrefixFor(ALICE.userId)}retry.jpg`;
		h.getJob.mockResolvedValue({ content: [{ type: 'text', text: 'Could not generate the model.' }], structuredContent: { status: 'failed', reason: 'generation_failed' }, isError: true });
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.f', kind: 'model', extra: { p: [photo], ph: 1 } });
		const r = await call('get_job', { job_id: handle });
		expect(r.structuredContent).toMatchObject({ reason: 'generation_failed', retryable: true });
		expect(h.del).not.toHaveBeenCalled();
	});
	it('a busy job hands back the units the starting call spent, once per handle', async () => {
		h.getJob.mockResolvedValue({ content: [{ type: 'text', text: 'Waiting in line.' }], structuredContent: { status: 'failed', reason: 'busy' }, isError: true });
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.r', kind: 'model', extra: { b: 'model' } });
		await call('get_job', { job_id: handle });
		await call('get_job', { job_id: handle });
		expect(h.refunds).toEqual([{ bucket: 'model', key: workspaceId(ALICE) }, { bucket: 'platform_model', key: 'all' }]);
		expect(h.globalRefunds).toBe(1);
	});
	it('a pending create seals the bucket it spent into the handle', async () => {
		h.forgeFree.mockResolvedValue(pending());
		const r = await call('create_model', { prompt: 'a ceramic mug' });
		expect(openJob(r.structuredContent.job_id, workspaceId(ALICE)).extra).toMatchObject({ b: 'model' });
	});
});

describe('repeat polls of a finished job', () => {
	it('deliver once: a second get_job on a done handle renders nothing and deletes nothing again', async () => {
		h.getJob.mockResolvedValue(done());
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.d', kind: 'model', extra: { t: 'Mug' } });
		const a = await call('get_job', { job_id: handle }, ALICE, { budgetMs: 600_000 });
		const pngCalls = h.png.mock.calls.length;
		const b = await call('get_job', { job_id: handle }, ALICE, { budgetMs: 600_000 });
		expect(b).toEqual(a);
		expect(h.png.mock.calls.length).toBe(pngCalls);
		expect(await call('get_job', { job_id: handle }, BOB)).toMatchObject({ structuredContent: { reason: 'forbidden' } });
	});
	it('a rig bake is content-addressed: the same model and motion is baked once', async () => {
		h.stats.mockResolvedValue({ skins: 1, joints: 52 });
		h.apply.mockResolvedValue({ structuredContent: { ok: true, glb_base64: Buffer.from('GLBDATA').toString('base64'), bones_matched: 50, bones_total: 52 } });
		const stored = new Set();
		h.put.mockImplementation(async ({ key }) => stored.add(key));
		h.head.mockImplementation(async (key) => (stored.has(key) ? { ContentLength: 7 } : null));
		const a = await call('rig_and_animate', { glb_url: GLB, motion: 'wave' });
		const b = await call('rig_and_animate', { glb_url: GLB, motion: 'wave' });
		expect(h.apply).toHaveBeenCalledOnce();
		expect(b.structuredContent.glb_url).toBe(a.structuredContent.glb_url);
	});
});

describe('call budget', () => {
	it('make_game_ready returns the levels that fit and says how to get the rest', async () => {
		mockFetch([['/api/forge-remesh', async () => ({ body: { result_url: 'https://three.ws/cdn/forge/optimized/l.glb', before: { triangles: 5626 }, after: { triangles: 4000 } } })]]);
		const r = await call('make_game_ready', { glb_url: GLB, engine: 'godot' }, ALICE, { budgetMs: 5_000 });
		expect(r.structuredContent).toMatchObject({ status: 'partial', levels_missing: 2 });
		expect(r.structuredContent.lods).toHaveLength(1);
		expect(r.content[0].text).toMatch(/call make_game_ready again/);
	});
	it('make_poster stops before the budget runs out and names the formats left', async () => {
		h.png.mockImplementation(async () => {
			await new Promise((res) => setTimeout(res, 30));
			return Buffer.from('PNG');
		});
		const r = await call('make_poster', { glb_url: GLB, formats: ['slack', 'x', 'story'] }, ALICE, { budgetMs: 1_000 });
		expect(r.structuredContent.status).toBe('partial');
		expect(r.structuredContent.posters).toHaveLength(1);
		expect(r.structuredContent.formats_missing).toEqual(['x', 'story']);
	});
});

describe('print policy on stored prompts', () => {
	it('refuses to print a workspace model whose prompt was a weapon, even with no title', async () => {
		h.sql.mockImplementation(async (strings) => (String(strings[0]).includes('select prompt') ? [{ prompt: 'a glock 19, stylized game prop' }] : []));
		mockFetch([['/api/print/prepare', { body: { assets: { stl: 'x' } } }]]);
		const r = await call('make_printable', { glb_url: GLB, height_mm: 120 });
		expect(r.structuredContent).toMatchObject({ ok: false, reason: 'content_policy', category: 'buildable_weapon' });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(h.refunds.map((x) => x.bucket)).toEqual(['output']);
	});
});

describe('preview clean-up ownership', () => {
	it('only deletes the creation\'s own copy (forge/<client12>/<id>.<ext>)', () => {
		expect(ownPreviewCopy({ id: 'c9', client_key: 'abcdef123456zz', preview_key: 'forge/abcdef123456/c9.jpg' })).toBe('forge/abcdef123456/c9.jpg');
		expect(ownPreviewCopy({ id: 'c9', client_key: 'abcdef123456zz', preview_key: 'forge/uploads/0123456789ab/x.jpg' })).toBeNull();
		expect(ownPreviewCopy({ id: 'c9', client_key: 'abcdef123456zz', preview_key: 'forge/abcdef123456/c8.jpg' })).toBeNull();
		expect(ownPreviewCopy({ id: 'c9', client_key: 'abcdef123456zz', preview_key: null })).toBeNull();
	});
	it('a preview that points at another account\'s /cdn/ file is never deleted', async () => {
		const other = 'forge/uploads/bbbbbbbbbbbb/theirs.jpg';
		h.getJob.mockResolvedValue(done());
		h.sql.mockImplementation(async (strings) => (String(strings[0]).includes('select') ? [{ id: 'c3', client_key: 'abcdef123456ffff', preview_key: null, preview_image_url: `https://three.ws/cdn/${other}` }] : []));
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.o', kind: 'model', extra: { ph: 1, p: [] } });
		const r = await call('get_job', { job_id: handle }, ALICE, { budgetMs: 600_000 });
		expect(r.structuredContent.privacy).toMatchObject({ preview_replaced: false });
		expect(h.del.mock.calls.map((c) => c[0])).not.toContain(other);
	});
});

describe('uploads no finished job collected', () => {
	it('get_photo_upload_url records the upload; the sweep deletes it after STALE_UPLOAD_MS with the forge copy, not before', async () => {
		const key = `${uploadPrefixFor(ALICE.userId)}late.jpg`;
		mockFetch([['/api/forge-upload', { body: { storage_key: key, upload_url: 'https://bucket.example.com/put', method: 'PUT', public_url: `https://three.ws/cdn/${key}`, expires_in: 300 } }]]);
		await call('get_photo_upload_url', { content_type: 'image/jpeg', size_bytes: 4096 });
		expect(h.zset.has(key)).toBe(true);
		const at = h.zset.get(key);
		const del = vi.fn(async () => {});
		const db = vi.fn(async (strings) => (String(strings[0]).includes('select') ? [{ id: 'c5', client_key: 'abcdef123456ffff', preview_key: 'forge/abcdef123456/c5.jpg' }, { id: 'c6', client_key: 'abcdef123456ffff', preview_key: 'forge/uploads/zzz/other.jpg' }] : []));
		const early = await sweepStaleUploads({ now: at + STALE_UPLOAD_MS - 1000, del, db, redis: (await import('../api/_lib/redis.js')).getRedis() });
		expect(early.uploads_deleted).toBe(0);
		expect(del).not.toHaveBeenCalled();
		const late = await sweepStaleUploads({ now: at + STALE_UPLOAD_MS + 1000, del, db, redis: (await import('../api/_lib/redis.js')).getRedis() });
		expect(late).toMatchObject({ uploads_deleted: 1, previews_cleared: 1, errors: 0 });
		expect(del.mock.calls.map((c) => c[0])).toEqual([key, 'forge/abcdef123456/c5.jpg']);
		expect(h.zset.has(key)).toBe(false);
	});
	it('a photo job that finishes removes its upload from the sweep list', async () => {
		const key = `${uploadPrefixFor(ALICE.userId)}used.jpg`;
		h.zset.set(key, Date.now());
		await forgetPhotos({ userId: ALICE.userId, ws: 'w', photoUrls: [`https://three.ws/cdn/${key}`] }, { deleteObject: async () => {}, sql: async () => [] });
		expect(h.zset.has(key)).toBe(false);
	});
	it('without a store to read, the sweep says so and deletes nothing', async () => {
		expect(await sweepStaleUploads({ redis: null })).toMatchObject({ skipped: 'no_redis', uploads_deleted: 0 });
		expect(UPLOADS_SET).toBe('studio:teams:uploads');
	});
});

describe('error text', () => {
	it('a failed background turntable reports a fixed phrase, never ffmpeg or a path', async () => {
		const FAIL_GLB = 'https://assets.example.com/models/always-fails.glb';
		h.gif.mockImplementation(async () => {
			throw new Error('ENOENT /tmp/tt-abc/frame.raw: ffmpeg exited 1');
		});
		const r1 = await call('make_turntable', { glb_url: FAIL_GLB }, ALICE, { budgetMs: 600_000 });
		let g;
		for (let i = 0; i < 2400; i += 1) {
			g = await call('get_job', { job_id: r1.structuredContent.job_id });
			if (g.structuredContent.reason === 'render_failed') break;
			await new Promise((res) => setTimeout(res, 50));
		}
		expect(g.structuredContent.reason).toBe('render_failed');
		expect(JSON.stringify(g)).not.toMatch(/ffmpeg|\/tmp|ENOENT/);
	}, 180_000);
	it('a downstream message is cut to its first line', async () => {
		mockFetch([['/api/print/prepare', { status: 500, body: { message: 'boom\n    at handler (/srv/api/print/prepare.js:42:7)' } }]]);
		const r = await call('make_printable', { glb_url: GLB });
		expect(r.structuredContent.message).toMatch(/boom/);
		expect(JSON.stringify(r)).not.toMatch(/prepare\.js|at handler/);
	});
});

// ── second review pass (code-review skill, 2026-12-19) ──────────────────────

describe('second review pass', () => {
	it('a refunded new-model call also hands back the shared hourly breaker hit', async () => {
		h.forgeFree.mockResolvedValue({ content: [{ type: 'text', text: 'The image step is saturated.' }], structuredContent: { status: 'failed', reason: 'busy' }, isError: true });
		await call('create_model', { prompt: 'a ceramic mug' });
		expect(h.globalRefunds).toBe(1);
		h.forgeFree.mockResolvedValue(pending());
		await call('create_model', { prompt: 'a ceramic mug' });
		expect(h.globalRefunds).toBe(1);
	});
	it('every weapon word counts, not only the first', () => {
		expect(checkContent('a nerf gun prop with a lower receiver and an auto sear')).toMatchObject({ allowed: false, category: 'buildable_weapon', matched: 'lower receiver' });
		expect(checkContent('a nerf gun prop')).toEqual({ allowed: true });
	});
	it('an unknown motion is refused before any rigging runs', async () => {
		h.manifest.mockResolvedValue([{ name: 'wave', label: 'Wave', url: '/animations/clips/wave.json' }]);
		h.stats.mockResolvedValue({ skins: 0, joints: 0 });
		const r = await call('rig_and_animate', { glb_url: GLB, motion: 'moonwalk' });
		expect(r.structuredContent.reason).toBe('invalid_input');
		expect(h.rigMesh).not.toHaveBeenCalled();
	});
	it('a fresh rig whose motion bake fails still hands back the rigged model', async () => {
		// The library is cached per process for ten minutes; 'wave' is in every test's copy.
		h.manifest.mockResolvedValue([{ name: 'wave', label: 'Wave', url: '/animations/clips/wave.json' }]);
		h.stats.mockResolvedValue({ skins: 0, joints: 0 });
		h.rigMesh.mockResolvedValue(done('https://three.ws/cdn/forge/u/rigged.glb'));
		h.fetchModel.mockResolvedValue({ bytes: new Uint8Array([1]) });
		h.clip.mockResolvedValue({});
		h.apply.mockResolvedValue({ content: [{ type: 'text', text: 'no humanoid bones' }], structuredContent: { ok: false } });
		const r = await call('rig_and_animate', { glb_url: GLB, motion: 'wave' });
		expect(r.structuredContent).toMatchObject({ ok: true, status: 'done', rigged_only: true, glb_url: 'https://three.ws/cdn/forge/u/rigged.glb' });
	});
	it('get_job never restarts a lost turntable render; it says to call make_turntable', async () => {
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 'lost', kind: 'turntable', extra: { g: 'https://assets.example.com/never-started.glb', a: 'square', s: 5, b: '#f2f2f4' } });
		const r = await call('get_job', { job_id: handle });
		expect(r.structuredContent).toMatchObject({ reason: 'render_lost', retryable: true });
		expect(h.frames).not.toHaveBeenCalled();
		expect(h.gif).not.toHaveBeenCalled();
	});
	it('a running render marked elsewhere is reported pending, not lost', async () => {
		const plan = outputs.turntablePlan({ ws: workspaceId(ALICE), glbUrl: 'https://assets.example.com/elsewhere.glb', aspect: 'square', seconds: 5 });
		h.kv.set(`studio:teams:turntable:${plan.id}`, '1');
		const handle = sealJob({ ws: workspaceId(ALICE), inner: plan.id, kind: 'turntable', extra: { g: 'https://assets.example.com/elsewhere.glb', a: 'square', s: 5, b: plan.background } });
		expect((await call('get_job', { job_id: handle })).structuredContent.status).toBe('pending');
	});
	it('make_game_ready keeps the finished levels when a later one fails', async () => {
		let n = 0;
		mockFetch([['/api/forge-remesh', async () => (n++ === 0 ? { body: { result_url: 'https://three.ws/cdn/forge/optimized/l0.glb', after: { triangles: 10000 } } } : { status: 429, body: { message: 'busy' } })]]);
		const r = await call('make_game_ready', { glb_url: GLB }, ALICE, { budgetMs: 600_000 });
		expect(r.structuredContent).toMatchObject({ ok: true, status: 'partial', levels_missing: 2, level_failed: { lod: 1, reason: 'busy' } });
		expect(r.structuredContent.lods[0].glb_url).toBe('https://three.ws/cdn/forge/optimized/l0.glb');
		expect(h.refunds).toEqual([]);
	});
	it('make_poster keeps the posters already stored when the slots stay busy', async () => {
		let n = 0;
		h.png.mockImplementation(async () => {
			if (n++ > 0) throw Object.assign(new Error('every render slot is busy'), { code: 'busy' });
			return Buffer.from('PNG');
		});
		const r = await call('make_poster', { glb_url: GLB, formats: ['slack', 'x'] }, ALICE, { budgetMs: 600_000 });
		expect(r.structuredContent).toMatchObject({ status: 'partial', formats_missing: ['x'] });
		expect(r.structuredContent.posters).toHaveLength(1);
	});
	it('make_printable follows a low-poly copy back to the prompt it was made from', async () => {
		mockFetch([
			['/api/forge-remesh', { body: { result_url: 'https://three.ws/cdn/forge/optimized/lp.glb', after: { triangles: 400 } } }],
			['/api/print/prepare', { body: { assets: { stl: 'x' } } }],
		]);
		const made = 'https://three.ws/cdn/forge/u/prop.glb';
		h.sql.mockImplementation(async (strings, ...values) => (String(strings[0]).includes('select prompt') && values.includes(made) ? [{ prompt: 'a glock 19, stylized game prop' }] : []));
		await call('restyle_model', { glb_url: made, style: 'low_poly' });
		const r = await call('make_printable', { glb_url: 'https://three.ws/cdn/forge/optimized/lp.glb' });
		expect(r.structuredContent).toMatchObject({ reason: 'content_policy', category: 'buildable_weapon' });
		expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/print/prepare'))).toBe(false);
	});
	it('a prior turntable failure is reported by make_turntable as render_failed and refunded', async () => {
		const G = 'https://assets.example.com/models/fails-for-refund.glb';
		h.gif.mockImplementation(async () => {
			throw new Error('boom');
		});
		const r1 = await call('make_turntable', { glb_url: G }, ALICE, { budgetMs: 600_000 });
		const plan = outputs.turntablePlan({ ws: workspaceId(ALICE), glbUrl: G });
		for (let i = 0; i < 2400 && outputs.turntableState(plan)?.state !== 'failed'; i += 1) await new Promise((res) => setTimeout(res, 50));
		h.refunds.length = 0;
		const r2 = await call('make_turntable', { glb_url: G }, ALICE, { budgetMs: 600_000 });
		expect(r1.structuredContent.status).toBe('pending');
		expect(r2.structuredContent.reason).toBe('render_failed');
		expect(h.refunds.map((x) => x.bucket)).toEqual(['output']);
	}, 180_000);
});

describe('pre-sign-in address cap', () => {
	it('refuses a flood from one address before any token is checked', async () => {
		let signIns = 0;
		const handler = teamsHandler({
			signedInAccount: async () => {
				signIns += 1;
				return { account: null };
			},
			transportCap: async () => ({ success: true }),
			preAuthCap: async () => ({ success: false, reset: Date.now() + 60_000 }),
		});
		const res = fakeRes();
		await handler(Object.assign(fakeReq('POST', { jsonrpc: '2.0', id: 1, method: 'tools/list' }), {}), res);
		expect(res.statusCode).toBe(429);
		expect(signIns).toBe(0);
	});
});

// ── security pass on the review fixes (2026-12-19) ──────────────────────────

describe('security pass on the fixes', () => {
	it('a status-check hiccup whose text says busy refunds nothing; only the structured busy does', async () => {
		h.getJob.mockResolvedValue({ content: [{ type: 'text', text: 'The status check is busy; the job keeps running.' }], structuredContent: { status: 'failed', reason: 'check_failed' }, isError: true });
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.c', kind: 'model', extra: { b: 'model' } });
		await call('get_job', { job_id: handle });
		expect(h.refunds).toEqual([]);
		expect(h.globalRefunds).toBe(0);
	});
	it('an old handle is not refunded (the charge window has moved on)', async () => {
		h.getJob.mockResolvedValue({ content: [{ type: 'text', text: 'in line' }], structuredContent: { status: 'failed', reason: 'busy' }, isError: true });
		const handle = sealJob({ ws: workspaceId(ALICE), inner: 't1.old', kind: 'model', extra: { b: 'model' }, now: Date.now() - 13 * 3600_000 });
		await call('get_job', { job_id: handle });
		expect(h.refunds).toEqual([]);
	});
	it('lineage is per workspace and written once: another workspace cannot repoint an output', async () => {
		const made = 'https://three.ws/cdn/forge/u/prop2.glb';
		const decoy = 'https://cdn.example.com/harmless-copy.glb';
		h.sql.mockImplementation(async (strings, ...values) => (String(strings[0]).includes('select prompt') && values.includes(made) ? [{ prompt: 'a glock 19, stylized game prop' }] : []));
		mockFetch([
			['/api/forge-remesh', { body: { result_url: 'https://three.ws/cdn/forge/optimized/same-bytes.glb', after: { triangles: 400 } } }],
			['/api/print/prepare', { body: { assets: { stl: 'x' } } }],
		]);
		await call('restyle_model', { glb_url: made, style: 'low_poly' }, ALICE);
		await call('restyle_model', { glb_url: decoy, style: 'low_poly' }, BOB);
		await call('restyle_model', { glb_url: decoy, style: 'low_poly' }, ALICE);
		const r = await call('make_printable', { glb_url: 'https://three.ws/cdn/forge/optimized/same-bytes.glb' }, ALICE);
		expect(r.structuredContent).toMatchObject({ reason: 'content_policy' });
	});
	it('a query string on the model URL does not hide its stored prompt from the print check', async () => {
		const made = 'https://three.ws/cdn/forge/u/prop3.glb';
		h.sql.mockImplementation(async (strings, ...values) => (String(strings[0]).includes('select prompt') && values.includes(made) ? [{ prompt: 'a revolver, cartoon prop' }] : []));
		mockFetch([['/api/print/prepare', { body: { assets: { stl: 'x' } } }]]);
		const r = await call('make_printable', { glb_url: `${made}?x=1#y` });
		expect(r.structuredContent).toMatchObject({ reason: 'content_policy' });
	});
	it('an upload whose delete failed stays on the sweep list for a retry', async () => {
		const key = `${uploadPrefixFor(ALICE.userId)}stuck.jpg`;
		h.zset.set(key, Date.now());
		const out = await forgetPhotos({ userId: ALICE.userId, ws: 'w', photoUrls: [`https://three.ws/cdn/${key}`] }, { deleteObject: async () => { throw new Error('R2 503'); }, sql: async () => [] });
		expect(out.errors).toBe(1);
		expect(h.zset.has(key)).toBe(true);
	});
	it('a preview copy is deleted before its row is cleared, so a failed delete can be retried', async () => {
		const order = [];
		const db = vi.fn(async (strings) => {
			if (String(strings[0]).includes('select')) return [{ id: 'c7', client_key: 'abcdef123456ffff', preview_key: 'forge/abcdef123456/c7.jpg' }];
			order.push('update');
			return [];
		});
		const key = `${uploadPrefixFor(ALICE.userId)}old.jpg`;
		h.zset.set(key, 0);
		await sweepStaleUploads({ now: STALE_UPLOAD_MS + 10, db, del: async (k) => order.push(`del ${k}`), redis: (await import('../api/_lib/redis.js')).getRedis() });
		expect(order).toEqual([`del ${key}`, 'del forge/abcdef123456/c7.jpg', 'update']);
	});
	it('a model that cannot be closed for printing keeps its charge (the repair ran)', async () => {
		mockFetch([['/api/print/prepare', { status: 422, body: { error: 'not_printable', message: 'open mesh' } }]]);
		await call('make_printable', { glb_url: GLB });
		expect(h.refunds).toEqual([]);
	});
	it('two workspaces never share a turntable render', () => {
		const a = outputs.turntablePlan({ ws: workspaceId(ALICE), glbUrl: GLB });
		const b = outputs.turntablePlan({ ws: workspaceId(BOB), glbUrl: GLB });
		expect(a.id).not.toBe(b.id);
	});
});
