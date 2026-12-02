// The Scene Forge MCP tools (api/_mcp3d/tools/scene-forge.js): what an agent
// gets back from each three_live_* proxy and scene_forge_* call, how
// texturePackUrl and https images are turned into the inline values the
// sandboxed worker reads, and how failures are reported. The worker, storage,
// SSRF guard, rate limiter and database-backed service calls are replaced at
// their module boundary; everything in the tool module itself runs for real.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	runTool: vi.fn(),
	uploadToolFiles: vi.fn(),
	fetchSafePublicUrl: vi.fn(),
	inlineImage: vi.fn(),
	rate: { success: true, reset: 0 },
	compileScene: vi.fn(),
	createScene: vi.fn(),
	startGym: vi.fn(),
	stepGym: vi.fn(),
	closeGym: vi.fn(),
}));

vi.mock('../api/_lib/scene-forge/worker.js', async (orig) => ({ ...(await orig()), runTool: h.runTool }));
vi.mock('../api/_lib/scene-forge/store.js', () => ({ uploadToolFiles: h.uploadToolFiles }));
vi.mock('../api/_lib/ssrf-guard.js', () => ({ fetchSafePublicUrl: h.fetchSafePublicUrl }));
vi.mock('../api/_lib/scene-forge/ai-proxy.js', () => ({ inlineImage: h.inlineImage }));
vi.mock('../api/_lib/rate-limit.js', () => {
	const limiter = async () => h.rate;
	return { limits: { sceneForgeIp: limiter, sceneForgeGlobal: limiter, sceneToolIp: limiter, sceneCompileIp: limiter } };
});
vi.mock('../api/_lib/scene-forge/service.js', async (orig) => ({
	...(await orig()),
	compileScene: h.compileScene,
	createScene: h.createScene,
	loadParent: async () => null,
	startGym: h.startGym,
	stepGym: h.stepGym,
	closeGym: h.closeGym,
}));

const { toolDefs } = await import('../api/_mcp3d/tools/scene-forge.js');
const { SceneForgeError } = await import('../api/_lib/scene-forge/worker.js');

const tool = (name) => toolDefs.find((t) => t.name === name);
const call = (name, args, auth = { userId: 'u1' }) => tool(name).handler(args, auth);
const CODE = 'const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); scene.add(box);';
const PACK = { format: 'three-live-texture-pack', version: 1, entries: {} };
const SCENE = {
	id: '0929ab91-cc3f-4eb7-a061-8d987f878fec',
	title: 'Desk',
	summary: 'A desk',
	url: 'https://three.ws/scene-forge/0929ab91-cc3f-4eb7-a061-8d987f878fec',
	playUrl: 'https://three.ws/scene-forge/play#s=z:abc',
	parentId: null,
	files: { glb: 'https://three.ws/cdn/s.glb', usdz: 'https://three.ws/cdn/s.usdz', js: 'https://three.ws/cdn/s.js', sheet: null, hero: null },
	stats: { meshCount: 6, lightCount: 2, vertexCount: 144 },
	diagnostics: [],
	code: CODE,
};

beforeEach(() => {
	vi.clearAllMocks();
	h.rate = { success: true, reset: 0 };
});

describe('Scene Forge MCP tools: catalog shape', () => {
	it('registers the two Scene Forge tools and all ten three-live tools once each', () => {
		const names = toolDefs.map((t) => t.name);
		expect(new Set(names).size).toBe(names.length);
		expect(names.sort()).toEqual(
			[
				'scene_forge_compile',
				'scene_forge_generate',
				'three_live_bake_textures',
				'three_live_convert',
				'three_live_from_image',
				'three_live_gym_close',
				'three_live_gym_reset',
				'three_live_gym_step',
				'three_live_link',
				'three_live_render',
				'three_live_sim',
				'three_live_validate',
			].sort(),
		);
	});

	it('exposes no filesystem or caller-chosen endpoint arguments', () => {
		for (const t of toolDefs) {
			const props = Object.keys(t.inputSchema.properties || {});
			for (const banned of ['inputPath', 'outputPath', 'texturePackPath', 'outputStripPath', 'aiEndpoint', 'aiImageEndpoint', 'base']) {
				expect(props, `${t.name} exposes ${banned}`).not.toContain(banned);
			}
		}
	});
});

describe('Scene Forge MCP tools: three_live_* proxies', () => {
	it('validate sends the cleaned script and returns the worker JSON plus image blocks, with no internal files key', async () => {
		h.runTool.mockResolvedValue({ json: { ok: true, summary: { meshCount: 1 } }, images: [{ base64: 'iVBOR', mime: 'image/png' }] });
		const res = await call('three_live_validate', { code: `  ${CODE}  ` });
		expect(h.runTool).toHaveBeenCalledWith('three_live_validate', { code: CODE });
		expect(res.structuredContent).toEqual({ ok: true, summary: { meshCount: 1 } });
		expect(res.content[1]).toEqual({ type: 'image', data: 'iVBOR', mimeType: 'image/png' });
		expect(res).not.toHaveProperty('files');
		expect(res.isError).toBeUndefined();
	});

	it('a worker-reported tool error comes back as isError with the worker text', async () => {
		h.runTool.mockResolvedValue({ isError: true, text: 'TL101 camera is inside a mesh' });
		const res = await call('three_live_render', { code: CODE });
		expect(res.isError).toBe(true);
		expect(res.content[0].text).toContain('TL101');
		expect(res.structuredContent).toEqual({ text: 'TL101 camera is inside a mesh' });
	});

	it('texturePackUrl is fetched through the SSRF guard and sent inline as texturePack', async () => {
		h.fetchSafePublicUrl.mockResolvedValue({ ok: true, status: 200, json: async () => PACK });
		h.runTool.mockResolvedValue({ json: { ok: true } });
		await call('three_live_sim', { code: CODE, texturePackUrl: 'https://three.ws/cdn/pack.json' });
		expect(h.fetchSafePublicUrl).toHaveBeenCalledWith('https://three.ws/cdn/pack.json', {}, expect.objectContaining({ maxBytes: 16 * 1024 * 1024 }));
		const sent = h.runTool.mock.calls[0][1];
		expect(sent.texturePack).toEqual(PACK);
		expect(sent).not.toHaveProperty('texturePackUrl');
	});

	it('rejects a texturePackUrl that is not a three-live pack, without calling the worker', async () => {
		h.fetchSafePublicUrl.mockResolvedValue({ ok: true, status: 200, json: async () => ({ hello: 'world' }) });
		const res = await call('three_live_validate', { code: CODE, texturePackUrl: 'https://example.com/x.json' });
		expect(res.isError).toBe(true);
		expect(res.structuredContent.code).toBe('invalid_input');
		expect(h.runTool).not.toHaveBeenCalled();
	});

	it('rejects texturePack and texturePackUrl together', async () => {
		const res = await call('three_live_convert', { code: CODE, texturePack: PACK, texturePackUrl: 'https://three.ws/cdn/pack.json' });
		expect(res.structuredContent).toMatchObject({ error: true, code: 'invalid_input' });
		expect(h.fetchSafePublicUrl).not.toHaveBeenCalled();
	});

	it('convert stores the written file and returns its URL and a spatial artifact', async () => {
		h.runTool.mockResolvedValue({ json: { format: 'glb', byteLength: 37788 }, files: [{ name: 'scene.glb', base64: 'Z2xURg==' }] });
		h.uploadToolFiles.mockResolvedValue([{ name: 'scene.glb', bytes: 37788, url: 'https://three.ws/cdn/scene-forge/tools/a.glb' }]);
		const res = await call('three_live_convert', { code: CODE, format: 'glb' });
		expect(h.uploadToolFiles).toHaveBeenCalledWith([{ name: 'scene.glb', base64: 'Z2xURg==' }]);
		expect(res.structuredContent.url).toBe('https://three.ws/cdn/scene-forge/tools/a.glb');
		expect(res.structuredContent.files).toHaveLength(1);
		expect(res.structuredContent.spatial).toBeTruthy();
		expect(res.content[0].text).toContain('scene.glb (37788 bytes): https://three.ws/cdn/scene-forge/tools/a.glb');
	});

	it('convert reports storage_unavailable when the file cannot be stored', async () => {
		h.runTool.mockResolvedValue({ json: { format: 'usdz' }, files: [{ name: 'scene.usdz', base64: 'AA==' }] });
		h.uploadToolFiles.mockRejectedValue(new Error('bucket down'));
		const res = await call('three_live_convert', { code: CODE, format: 'usdz' });
		expect(res.isError).toBe(true);
		expect(res.structuredContent.code).toBe('storage_unavailable');
	});

	it('bake returns the stored pack URL as texturePackUrl', async () => {
		h.runTool.mockResolvedValue({ json: { generated: ['8c4e43bdffdd5722'] }, files: [{ name: 'texture-pack.json', base64: 'e30=' }] });
		h.uploadToolFiles.mockResolvedValue([{ name: 'texture-pack.json', bytes: 2, url: 'https://three.ws/cdn/scene-forge/tools/p.json' }]);
		const res = await call('three_live_bake_textures', { code: CODE });
		expect(res.structuredContent.texturePackUrl).toBe('https://three.ws/cdn/scene-forge/tools/p.json');
	});

	it('from_image inlines an https image before sending it to the sandbox', async () => {
		h.inlineImage.mockResolvedValue({ imageBase64: 'iVBOR', mimeType: 'image/png' });
		h.runTool.mockResolvedValue({ json: { code: CODE, applied: true } });
		await call('three_live_from_image', { image: 'https://three.ws/cdn/photo.png' });
		expect(h.inlineImage).toHaveBeenCalledWith('https://three.ws/cdn/photo.png');
		expect(h.runTool.mock.calls[0][1].image).toBe('data:image/png;base64,iVBOR');
	});

	it('from_image passes a data URI through untouched and refuses other image types', async () => {
		h.runTool.mockResolvedValue({ json: { code: CODE } });
		await call('three_live_from_image', { image: 'data:image/jpeg;base64,/9j/4AAQ' });
		expect(h.inlineImage).not.toHaveBeenCalled();
		expect(h.runTool.mock.calls[0][1].image).toBe('data:image/jpeg;base64,/9j/4AAQ');

		h.runTool.mockClear();
		h.inlineImage.mockResolvedValue({ imageBase64: 'R0lG', mimeType: 'image/gif' });
		const res = await call('three_live_from_image', { image: 'https://three.ws/cdn/anim.gif' });
		expect(res.structuredContent.code).toBe('invalid_input');
		expect(h.runTool).not.toHaveBeenCalled();
	});
});

describe('Scene Forge MCP tools: failures', () => {
	it('a rate limit comes back with retry_after and the worker is not called', async () => {
		h.rate = { success: false, reset: Date.now() + 30_000 };
		const res = await call('three_live_validate', { code: CODE });
		expect(res.isError).toBe(true);
		expect(res.structuredContent.code).toBe('rate_limited');
		expect(res.structuredContent.retry_after).toBeGreaterThanOrEqual(29);
		expect(h.runTool).not.toHaveBeenCalled();
	});

	it('an unexpected error is reported as internal_error without leaking its message', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		h.runTool.mockRejectedValue(new Error('ECONNRESET 10.0.0.4:8080'));
		const res = await call('three_live_link', { code: CODE });
		expect(res.structuredContent).toMatchObject({ error: true, code: 'internal_error' });
		expect(res.content[0].text).not.toContain('10.0.0.4');
		spy.mockRestore();
	});

	it('scene_forge_generate surfaces the last compiler problem when every build failed', async () => {
		h.createScene.mockRejectedValue(new SceneForgeError('scene_failed', 'The scene did not compile after 3 builds.', 422, { lastProblem: 'TL204 floor missing' }));
		const res = await call('scene_forge_generate', { prompt: 'a wooden desk with a lamp' });
		expect(res.structuredContent).toMatchObject({ code: 'scene_failed', lastProblem: 'TL204 floor missing' });
		expect(res.content[0].text).toContain('Last compiler problem: TL204 floor missing');
	});

	it('scene_forge_generate returns the saved scene with its files and build count', async () => {
		h.createScene.mockResolvedValue({ scene: SCENE, attempts: 2 });
		const res = await call('scene_forge_generate', { prompt: 'a wooden desk with a lamp' });
		expect(h.createScene).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'a wooden desk with a lamp', user: { id: 'u1' } }));
		expect(res.structuredContent).toMatchObject({ id: SCENE.id, attempts: 2, playUrl: SCENE.playUrl, files: SCENE.files });
		expect(res.content[0].text).toMatch(/^Compiled in 2 builds\. Desk: 6 meshes/);
	});

	it('scene_forge_compile returns ok:false with line-level diagnostics when the compiler rejects the script', async () => {
		h.compileScene.mockResolvedValue({
			ok: false,
			stage: 'validate',
			error: null,
			validation: { diagnostics: [{ severity: 'error', code: 'TL301', line: 4, message: 'mesh floats above the floor', hint: 'set position.y to 0.5' }] },
		});
		const res = await call('scene_forge_compile', { code: CODE });
		expect(res.isError).toBe(true);
		expect(res.structuredContent).toMatchObject({ ok: false, stage: 'validate' });
		expect(res.content[0].text).toContain('error TL301 line 4: mesh floats above the floor (set position.y to 0.5)');
	});
});

describe('Scene Forge MCP tools: gym episodes', () => {
	it('gym_reset needs code or sceneId', async () => {
		const res = await call('three_live_gym_reset', {});
		expect(res.structuredContent.code).toBe('code_required');
		expect(h.startGym).not.toHaveBeenCalled();
	});

	it('gym_step refuses a sessionId that is not a uuid before touching the database', async () => {
		const res = await call('three_live_gym_step', { sessionId: '../../etc' });
		expect(res.structuredContent.code).toBe('invalid_session');
		expect(h.stepGym).not.toHaveBeenCalled();
	});

	it('gym_step only offers the action types the three-live gym accepts', () => {
		// The gym rejects push and impulse ("Unknown action type 'push'"); the
		// schema used to share the simulator's list and invite them.
		const step = toolDefs.find((t) => t.name === 'three_live_gym_step');
		const type = step.inputSchema.properties.actions.items.properties.type;
		expect(type.enum).toEqual(['select', 'explode', 'sendEvent', 'damage', 'heal', 'moveCharacter']);
		expect(type.description).not.toMatch(/\bpush\b|\bimpulse\b/);
	});

	it('gym_reset returns the session, the observation and the frame as an image block', async () => {
		h.startGym.mockResolvedValue({ sessionId: SCENE.id, observation: { t: 0, score: 0 }, frame: { base64: 'iVBOR', mime: 'image/png' } });
		const res = await call('three_live_gym_reset', { code: CODE, includeFrame: true });
		expect(h.startGym).toHaveBeenCalledWith(expect.objectContaining({ code: CODE, includeFrame: true, user: { id: 'u1' } }));
		expect(res.structuredContent).toEqual({ sessionId: SCENE.id, observation: { t: 0, score: 0 } });
		expect(res.content[1]).toEqual({ type: 'image', data: 'iVBOR', mimeType: 'image/png' });
	});

	it('gym_close says whether the episode was still open', async () => {
		h.closeGym.mockResolvedValue({ sessionId: SCENE.id, closed: false });
		const res = await call('three_live_gym_close', { sessionId: SCENE.id });
		expect(res.content[0].text).toBe(`Episode ${SCENE.id} was already closed.`);
	});
});
