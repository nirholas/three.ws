// Scene Forge for agents: scene_forge_generate, scene_forge_compile, and
// Google's ten three-live MCP tools (three_live_*), served from our sandboxed
// three-live worker (workers/three-live, Apache-2.0 three-live-cli 1.5.1).
//
// scene_forge_* are the same pipeline as three.ws/scene-forge
// (api/_lib/scene-forge/service.js): a model writes a three-live scene script,
// the compiler checks it, TL diagnostics go back for repair, and the scene is
// saved with GLB, USDZ, a contact sheet and a permalink.
//
// three_live_* keep three-live's own names, argument names and result shapes,
// so an agent that already knows the local three-live MCP server works here
// unchanged. What differs is what a hosted sandbox has to differ on:
//   - no filesystem: inputPath, outputPath, texturePackPath and outputStripPath
//     are gone; scripts arrive as `code`, packs as `texturePack` or
//     `texturePackUrl`, and written files come back as URLs;
//   - no caller-chosen endpoints: aiEndpoint, aiImageEndpoint and link `base`
//     are fixed by the server (the three.ws AI proxy and /scene-forge/play);
//   - gym episodes live in the three.ws database, so a sessionId survives
//     between calls on a stateless worker, and gym_reset also takes a saved
//     Scene Forge `sceneId`.

import { SceneForgeError, UUID_RE, cleanCode, cleanPrompt, closeGym, compileScene, createScene, loadParent, startGym, stepGym } from '../../_lib/scene-forge/service.js';
import { runTool } from '../../_lib/scene-forge/worker.js';
import { uploadToolFiles } from '../../_lib/scene-forge/store.js';
import { buildSpatialArtifact } from '../../_lib/spatial-mcp.js';
import { fetchSafePublicUrl } from '../../_lib/ssrf-guard.js';
import { inlineImage } from '../../_lib/scene-forge/ai-proxy.js';
import { limits } from '../../_lib/rate-limit.js';

const MAX_PACK_BYTES = 16 * 1024 * 1024;
const MAX_IMAGE_REF_CHARS = Math.ceil((12 * 1024 * 1024 * 4) / 3) + 64;

// The same buckets as POST /api/scene-forge, keyed by the MCP principal.
function rateKey(auth) {
	return auth?.userId || auth?.rateKey || 'anon';
}

async function limit(limiter, key, what) {
	const rl = await limiter(key);
	if (rl.success) return;
	const retryAfter = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1000));
	throw new SceneForgeError('rate_limited', `${what} rate limit reached. Retry in ${retryAfter} s.`, 429, { retry_after: retryAfter });
}

const forgeLimit = async (auth) => {
	await limit(limits.sceneForgeIp, rateKey(auth), 'Scene Forge');
	await limit(() => limits.sceneForgeGlobal(), 'global', 'Scene Forge');
};
const toolLimit = (auth) => limit(limits.sceneToolIp, rateKey(auth), 'three-live tool');

function failure(err) {
	const known = err instanceof SceneForgeError;
	const message = known ? err.message : 'Scene Forge could not finish this call. Try again.';
	if (!known) console.error('[mcp3d scene-forge] tool failed:', err?.message);
	const lastProblem = known && err.code === 'scene_failed' ? err.detail?.lastProblem || null : null;
	return {
		content: [{ type: 'text', text: lastProblem ? `${message}\nLast compiler problem: ${typeof lastProblem === 'string' ? lastProblem : JSON.stringify(lastProblem).slice(0, 1500)}` : message }],
		structuredContent: {
			error: true,
			code: known ? err.code : 'internal_error',
			message,
			...(lastProblem ? { lastProblem } : {}),
			...(known && err.code === 'rate_limited' ? { retry_after: err.detail?.retry_after } : {}),
		},
		isError: true,
	};
}

function userOf(auth) {
	return auth?.userId ? { id: auth.userId } : null;
}

function sceneText(scene, lead) {
	const s = scene.stats || {};
	const lines = [
		`${lead}${scene.title}: ${s.meshCount ?? 0} meshes, ${s.lightCount ?? 0} lights, ${s.vertexCount ?? 0} vertices${s.hasInteractivity ? ', interactive' : ''}.`,
		`Page: ${scene.url}`,
		scene.playUrl ? `Play link (any browser, AR on phones): ${scene.playUrl}` : null,
		`GLB: ${scene.files.glb}`,
		scene.files.usdz ? `USDZ (iOS Quick Look, visionOS): ${scene.files.usdz}` : null,
		scene.files.sheet ? `Contact sheet: ${scene.files.sheet}` : null,
		`Script: ${scene.files.js}`,
		scene.diagnostics?.length ? `Compiler notes: ${scene.diagnostics.slice(0, 6).map((d) => `${d.code} ${d.message}`).join('; ')}` : null,
	];
	return lines.filter(Boolean).join('\n');
}

function sceneResult(scene, lead, extra = {}) {
	return {
		content: [{ type: 'text', text: sceneText(scene, lead) }],
		structuredContent: {
			id: scene.id,
			title: scene.title,
			summary: scene.summary,
			url: scene.url,
			playUrl: scene.playUrl,
			parentId: scene.parentId,
			files: scene.files,
			stats: scene.stats,
			diagnostics: scene.diagnostics,
			code: scene.code,
			spatial: buildSpatialArtifact({ glbUrl: scene.files.glb, kind: 'scene', viewerUrl: scene.url, title: scene.title, poster: scene.files.hero }),
			...extra,
		},
	};
}

// ── three_live_* proxies ────────────────────────────────────────────────────

/** Resolve texturePackUrl into the inline texturePack the CLI reads. */
async function resolvePack(args) {
	if (!args.texturePackUrl) return args;
	const { texturePackUrl, ...rest } = args;
	if (rest.texturePack) throw new SceneForgeError('invalid_input', 'Pass texturePack or texturePackUrl, not both.', 400);
	let res;
	try {
		res = await fetchSafePublicUrl(String(texturePackUrl), {}, { maxBytes: MAX_PACK_BYTES, timeoutMs: 20_000 });
	} catch (err) {
		throw new SceneForgeError('invalid_input', `Could not fetch texturePackUrl: ${String(err?.message || err).slice(0, 200)}`, 400);
	}
	if (!res.ok) throw new SceneForgeError('invalid_input', `texturePackUrl answered HTTP ${res.status}.`, 400);
	const pack = await res.json().catch(() => null);
	if (!pack || pack.format !== 'three-live-texture-pack') throw new SceneForgeError('invalid_input', 'texturePackUrl is not a three-live texture pack.', 400);
	return { ...rest, texturePack: pack };
}

// The worker's sandbox only reads inline images, so an https reference is
// fetched here, through the SSRF guard, and inlined.
async function inlineDataUri(ref) {
	const value = String(ref || '').trim();
	if (value.startsWith('data:')) return value;
	const { imageBase64, mimeType } = await inlineImage(value);
	if (!/^image\/(png|jpeg|webp)$/.test(mimeType)) throw new SceneForgeError('invalid_input', 'The image must be PNG, JPEG or WebP.', 400);
	return `data:${mimeType};base64,${imageBase64}`;
}

function imageBlocks(images) {
	return (Array.isArray(images) ? images : [])
		.filter((i) => i && typeof i.base64 === 'string' && i.base64)
		.map((i) => ({ type: 'image', data: i.base64, mimeType: i.mime || 'image/png' }));
}

function frameBlocks(frame) {
	return frame?.base64 ? [{ type: 'image', data: frame.base64, mimeType: frame.mime || 'image/png' }] : [];
}

async function proxy(name, args, { uploadFiles = false } = {}) {
	const out = await runTool(name, args);
	let files = [];
	if (uploadFiles && out.files?.length) {
		try {
			files = await uploadToolFiles(out.files);
		} catch (err) {
			throw new SceneForgeError('storage_unavailable', 'The tool ran but its output file could not be stored. Try again.', 503, err?.message);
		}
	}
	const json = out.json && typeof out.json === 'object' ? out.json : null;
	const textBody = json ? JSON.stringify(json) : String(out.text || out.error || '');
	const fileLines = files.map((f) => `${f.name} (${f.bytes} bytes): ${f.url}`).join('\n');
	return {
		content: [{ type: 'text', text: [textBody, fileLines].filter(Boolean).join('\n') || `${name} finished.` }, ...imageBlocks(out.images)],
		structuredContent: { ...(json || { text: out.text || null }), ...(files.length ? { files } : {}) },
		...(out.isError ? { isError: true } : {}),
		files,
	};
}

function stripFiles(result) {
	const { files: _files, ...rest } = result;
	return rest;
}

// ── Shared schema pieces (three-live 1.5.1's own descriptions) ─────────────

const CODE = {
	type: 'string',
	minLength: 1,
	maxLength: 200_000,
	description: 'Inline Three.js scene script (using the pre-defined `THREE`, `scene` and `camera` globals) or an HTML document with <three-live> / <xr-live>.',
};
const TEXTURE_PACK = {
	type: 'object',
	description: 'Optional AI texture pack (`{format: "three-live-texture-pack", version: 1, entries}`) so `userData.xr.material.prompt` textures resolve; without it the preset fallback is used.',
};
const TEXTURE_PACK_URL = {
	type: 'string',
	format: 'uri',
	maxLength: 2048,
	description: 'URL of a texture pack JSON, e.g. the one three_live_bake_textures returned. Use instead of texturePack.',
};
const VEC3 = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
const VIEW = { type: 'string', enum: ['camera', 'front', 'top', 'right', 'iso'] };
const ACTION = {
	type: 'object',
	properties: {
		type: { type: 'string', description: 'select, squeeze, hover, moveCharacter, push, impulse, setScore and the other three-live simulator action types.' },
		target: { type: 'string', description: 'Node name the action applies to.' },
		at: { type: 'number', minimum: 0, description: 'Seconds after the start of the run (sim) or step (gym).' },
		duration: { type: 'number', minimum: 0 },
		direction: { type: 'array', items: { type: 'number' } },
		amount: { type: 'number' },
		jump: { type: 'boolean' },
	},
	required: ['type'],
};
// three-live's gym accepts a smaller action set than its simulator: push,
// impulse, squeeze, hover and setScore are simulator-only, and the gym answers
// them with "Unknown action type" (compiler/src/gym.rs ACTION_TYPES).
const GYM_ACTION = {
	type: 'object',
	properties: {
		type: {
			type: 'string',
			enum: ['select', 'explode', 'sendEvent', 'damage', 'heal', 'moveCharacter'],
			description:
				'select taps `target` (fires its onSelect behaviors); explode sets the explode factor; sendEvent fires `eventId`; ' +
				'damage and heal change `target` health by `amount`; moveCharacter walks the character along `direction`, optionally with `jump`.',
		},
		target: { type: 'string', description: 'Node name the action applies to.' },
		at: { type: 'number', minimum: 0, description: 'Seconds into this step before the action fires.' },
		duration: { type: 'number', minimum: 0, description: 'Seconds a moveCharacter keeps walking (default: the rest of the step).' },
		direction: VEC3,
		jump: { type: 'boolean' },
		factor: { type: 'number', minimum: 0, maximum: 2, description: 'Explode factor, 0 to 1 (up to 2 overdrives it).' },
		eventId: { type: 'string', maxLength: 200, description: 'Custom event id for sendEvent.' },
		amount: { type: 'number', description: 'Health delta for damage or heal.' },
	},
	required: ['type'],
};
const GYM_FRAME = {
	includeFrame: { type: 'boolean', default: false, description: 'Also return a rendered PNG of the observation.' },
	view: { ...VIEW, default: 'camera', description: 'Viewport for includeFrame.' },
	width: { type: 'integer', minimum: 64, maximum: 1024, description: 'Frame width (default 384).' },
	height: { type: 'integer', minimum: 64, maximum: 1024, description: 'Frame height (default 288).' },
	watch: { type: 'array', items: { type: 'string', maxLength: 80 }, maxItems: 64, description: 'Only report these node names in observations (default: all nodes, at most 64).' },
};
const SESSION_ID = { type: 'string', format: 'uuid', description: 'The sessionId three_live_gym_reset returned.' };

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const toolDefs = [
	{
		name: 'scene_forge_generate',
		title: 'Generate an interactive 3D scene (three-live: GLB, USDZ, play link)',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
		description:
			'Turn a sentence into a compiled, interactive Three.js scene: a model writes a three-live scene script, the three-live ' +
			'compiler checks it (spatial layout, camera framing, grounding, collisions, lighting, XR accessibility, TL100-TL606), ' +
			'its diagnostics go back for repair, and the scene is saved with a GLB, a USDZ for iPhone and Vision Pro, a contact ' +
			'sheet, the script, a permalink page and a play link that opens on any phone with View in AR. Scenes can carry ' +
			'physics, joints, grabbable objects, objectives and behaviour graphs. Use it for rooms, dioramas, toys, small games ' +
			'and interactive explainers; use text_to_3d for a single detailed mesh and cad_generate for dimensioned parts. Pass ' +
			'parent_id to refine a saved scene. Takes 30-120 seconds.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['prompt'],
			properties: {
				prompt: { type: 'string', minLength: 3, maxLength: 1200, description: 'The scene to make, or the change to make when refining.' },
				parent_id: { type: 'string', format: 'uuid', description: 'Refine this saved Scene Forge scene instead of starting fresh.' },
			},
		},
		async handler(args, auth) {
			try {
				const prompt = cleanPrompt(args.prompt);
				await forgeLimit(auth);
				const parent = await loadParent(args.parent_id);
				const { scene, attempts } = await createScene({ prompt, parent, user: userOf(auth) });
				return sceneResult(scene, `Compiled in ${attempts} build${attempts === 1 ? '' : 's'}. `, { attempts });
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'scene_forge_compile',
		title: 'Compile and save a three-live scene script',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		description:
			'Compile a three-live scene script you wrote or edited (for example one from three_live_from_image, or a saved scene ' +
			'you changed) and save it as a Scene Forge scene with GLB, USDZ, contact sheet, permalink and play link. No model is ' +
			'involved. A script the compiler rejects is returned with its diagnostics (ok:false) so you can fix the lines and call ' +
			'again; run three_live_validate first to iterate without saving. Use this when a script is ready to keep.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['code'],
			properties: {
				code: CODE,
				parent_id: { type: 'string', format: 'uuid', description: 'The saved scene this script was edited from, to keep its lineage.' },
				prompt: { type: 'string', maxLength: 1200, description: 'Optional note on what this version is or changes.' },
			},
		},
		async handler(args, auth) {
			try {
				const code = cleanCode(args.code);
				await limit(limits.sceneCompileIp, rateKey(auth), 'Scene compile');
				const out = await compileScene({ code, parentId: args.parent_id, prompt: args.prompt, user: userOf(auth) });
				if (out.ok) return sceneResult(out.scene, 'Saved. ', { ok: true });
				const diags = out.validation?.diagnostics || [];
				return {
					content: [
						{
							type: 'text',
							text: `The compiler rejected this script at the ${out.stage} stage.${out.error ? ` ${String(out.error).split('\n')[0]}` : ''}\n${diags
								.slice(0, 20)
								.map((d) => `${d.severity || 'error'} ${d.code}${d.line ? ` line ${d.line}` : ''}: ${d.message}${d.hint ? ` (${d.hint})` : ''}`)
								.join('\n')}`,
						},
					],
					structuredContent: { ok: false, stage: out.stage, error: out.error, diagnostics: diags },
					isError: true,
				};
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_validate',
		title: 'Validate Three.js Scene & Spatial Layout',
		annotations: READ_ONLY,
		description:
			'Validate a Three.js scene script or HTML document (<three-live>/<xr-live>) and run the three-live 3D spatial, camera ' +
			'frustum, grounding, AABB collision, lighting and 3D/XR accessibility linter (TL100-TL606). Returns the scene summary, ' +
			'every node with its bounds and traits, and the diagnostics with fix hints. Fast and free: call it after every edit. Use this after every edit to a script.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['code'],
			properties: {
				code: CODE,
				cameraFov: { type: 'number', minimum: 1, maximum: 179, description: 'Optional vertical field of view in degrees (default 45).' },
				cameraPosition: { ...VEC3, description: 'Optional camera eye position override [x, y, z] in meters for frustum and visibility checks.' },
				cameraTarget: { ...VEC3, description: 'Optional camera look-at target override [x, y, z] in meters.' },
				texturePack: TEXTURE_PACK,
				texturePackUrl: TEXTURE_PACK_URL,
			},
		},
		async handler(args, auth) {
			try {
				await toolLimit(auth);
				return stripFiles(await proxy('three_live_validate', await resolvePack({ ...args, code: cleanCode(args.code) })));
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_render',
		title: 'Render Headless 3D Contact Sheet',
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		description:
			'Render a Three.js scene script or HTML document headlessly into a 4-up contact sheet PNG (CAMERA, FRONT +Z, TOP +Y ' +
			'FRUSTUM, ISO 45 deg), a single viewport PNG, or a temporal filmstrip / 360-degree turntable. Returns the image to ' +
			'vision-capable agents with spatial diagnostics. Pass `reference` (a data:image URI of a photo, mockup or sketch) to ' +
			'get a REFERENCE | RENDER | OVERLAY comparison at the reference aspect ratio. Use this to see a scene before saving it, or to compare it with a reference.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['code'],
			properties: {
				code: CODE,
				view: { type: 'string', enum: ['quad', 'camera', 'front', 'top', 'right', 'iso'], default: 'quad', description: 'quad (4-up contact sheet) or one view.' },
				width: { type: 'integer', minimum: 64, maximum: 2048, description: 'Image width (default 1024 for quad, 512 for one view).' },
				height: { type: 'integer', minimum: 64, maximum: 2048, description: 'Image height (default 1024 for quad, 512 for one view).' },
				grid: { type: 'boolean', default: true, description: 'Draw the 1.0 m / 0.25 m ground grid and origin axes.' },
				annotations: { type: 'boolean', default: true, description: 'Draw AABB wireframes and node name callouts.' },
				turntable: { type: 'boolean', default: false, description: 'Render a 360-degree turntable orbit across frames.' },
				frames: { type: 'integer', minimum: 1, maximum: 16, description: 'Frames for a filmstrip or turntable.' },
				duration: { type: 'number', minimum: 0, maximum: 60, default: 2, description: 'Seconds covered by a multi-frame capture.' },
				reference: { type: 'string', maxLength: MAX_IMAGE_REF_CHARS, pattern: '^data:image/(png|jpeg);base64,', description: 'Reference image to match, as a data:image/png or data:image/jpeg base64 URI.' },
				triggerSelect: { type: 'string', maxLength: 80, description: 'Interactive node name whose onSelect fires at t = 0.' },
				texturePack: TEXTURE_PACK,
				texturePackUrl: TEXTURE_PACK_URL,
			},
		},
		async handler(args, auth) {
			try {
				await toolLimit(auth);
				return stripFiles(await proxy('three_live_render', await resolvePack({ ...args, code: cleanCode(args.code) })));
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_convert',
		title: 'Compile Three.js to GLB or USDZ',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		description:
			'Compile a Three.js scene script or HTML document into binary glTF 2.0 (.glb) or Apple 64-byte-aligned USDZ for ' +
			'Android (Filament, Jetpack XR SceneCore), iOS and visionOS (RealityKit, Quick Look) and the web. Returns a download ' +
			'URL for the file plus the compiler summary. Use this to export an unsaved script; a saved Scene Forge scene already carries both files.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['code'],
			properties: {
				code: CODE,
				format: { type: 'string', enum: ['glb', 'usdz'], default: 'glb', description: 'Target container format.' },
				texturePack: TEXTURE_PACK,
				texturePackUrl: TEXTURE_PACK_URL,
			},
		},
		async handler(args, auth) {
			try {
				await toolLimit(auth);
				const res = await proxy('three_live_convert', await resolvePack({ ...args, code: cleanCode(args.code) }), { uploadFiles: true });
				const glb = res.files.find((f) => f.name.endsWith('.glb'));
				if (glb && !res.isError) res.structuredContent.spatial = buildSpatialArtifact({ glbUrl: glb.url, kind: 'scene', title: 'three-live scene' });
				const file = res.files[0];
				if (file && !res.isError) res.structuredContent.url = file.url;
				return stripFiles(res);
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_sim',
		title: 'Run 60 Hz Spatial & Physics Simulation',
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		description:
			'Simulate a scene deterministically at 60 Hz: KHR_interactivity behaviour graphs, orbit and explode traits, xr-live-sim ' +
			'rigid-body physics, joints (hinge, slider, spring, ball), character controllers, steering agents, hit zones and ' +
			'objectives. Pass timed actions (e.g. [{"at":0.2,"type":"select","target":"crystal"}]) to drive it. Returns every ' +
			'body\'s start and end transform, score, scenario state, fired events and audio cues, and optionally a filmstrip. Use this to check that physics and interactions behave before shipping a scene.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['code'],
			properties: {
				code: CODE,
				duration: { type: 'number', minimum: 0.1, maximum: 60, default: 2, description: 'Simulated seconds (default 2, max 60).' },
				actions: { type: 'array', items: ACTION, maxItems: 200, description: 'Timed interaction events.' },
				includeFilmstrip: { type: 'boolean', default: false, description: 'Render a keyframe filmstrip PNG.' },
				snapshotFrames: { type: 'array', items: { type: 'integer', minimum: 0 }, maxItems: 16, description: '60 Hz tick indices for the filmstrip, e.g. [0, 30, 60].' },
				texturePack: TEXTURE_PACK,
				texturePackUrl: TEXTURE_PACK_URL,
			},
		},
		async handler(args, auth) {
			try {
				await toolLimit(auth);
				return stripFiles(await proxy('three_live_sim', await resolvePack({ ...args, code: cleanCode(args.code) })));
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_link',
		title: 'Share Three.js Scene as a Playground Link',
		annotations: READ_ONLY,
		description:
			'Validate a scene script and return a three.ws play link that opens it on any desktop or phone browser, with View in ' +
			'AR on iPhone and Android. The scene rides in the URL fragment (raw DEFLATE + base64url), so nothing is stored. ' +
			'Optionally returns the link as a QR code (qrText and qrSvg). Fails, listing the errors, when the scene does not compile. Use this to share a scene without saving it.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['code'],
			properties: {
				code: CODE,
				qr: { type: 'boolean', default: false, description: 'Also return the link as a QR code when it is short enough to scan.' },
			},
		},
		async handler(args, auth) {
			try {
				await toolLimit(auth);
				return stripFiles(await proxy('three_live_link', { ...args, code: cleanCode(args.code) }));
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_gym_reset',
		title: 'Start Agent Gym Episode',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		description:
			'Start a closed-loop gym episode on a scene with userData.xr traits (character controllers, objectives, hit zones, ' +
			'agents, joints, physics) and get a sessionId plus the t = 0 observation (body positions, health, score, scenario ' +
			'state). Then call three_live_gym_step to act, observe and react, like a reinforcement-learning environment. ' +
			'Deterministic at 60 Hz. Pass a script as code, or the id of a saved Scene Forge scene as sceneId. Use this to play or test a game-like scene step by step.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				code: CODE,
				sceneId: { type: 'string', format: 'uuid', description: 'A saved Scene Forge scene to play instead of code.' },
				...GYM_FRAME,
			},
		},
		async handler(args, auth) {
			try {
				if (!args.code && !args.sceneId) throw new SceneForgeError('code_required', 'Pass code or sceneId.', 400);
				await toolLimit(auth);
				const out = await startGym({ ...args, user: userOf(auth) });
				return {
					content: [{ type: 'text', text: JSON.stringify({ sessionId: out.sessionId, observation: out.observation }) }, ...frameBlocks(out.frame)],
					structuredContent: { sessionId: out.sessionId, observation: out.observation },
				};
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_gym_step',
		title: 'Step Agent Gym Episode',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
		description:
			'Advance a gym episode: apply actions now (or `at` seconds into the step), simulate `ticks` 60 Hz ticks, and return ' +
			'the new observation with reward (score gained this step), events, audio cues and new objectives, and done when the ' +
			'scenario reaches victory or defeat or the episode hits its 120 s / 240-step limit. Use this after three_live_gym_reset, once per decision.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['sessionId'],
			properties: {
				sessionId: SESSION_ID,
				actions: { type: 'array', items: GYM_ACTION, maxItems: 64, description: 'Actions this step, e.g. [{"type":"moveCharacter","direction":[1,0,0],"jump":true}] or [{"type":"select","target":"Lamp"}]. Empty to just let physics run.' },
				ticks: { type: 'integer', minimum: 1, maximum: 600, default: 30, description: '60 Hz ticks to advance (default 30 = 0.5 s).' },
				...GYM_FRAME,
			},
		},
		async handler(args, auth) {
			try {
				if (!UUID_RE.test(String(args.sessionId))) throw new SceneForgeError('invalid_session', 'sessionId must be the id three_live_gym_reset returned.', 400);
				await toolLimit(auth);
				const out = await stepGym(args);
				return {
					content: [{ type: 'text', text: JSON.stringify({ sessionId: out.sessionId, steps: out.steps, observation: out.observation }) }, ...frameBlocks(out.frame)],
					structuredContent: { sessionId: out.sessionId, steps: out.steps, observation: out.observation },
				};
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_gym_close',
		title: 'Close Agent Gym Episode',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		description: 'End a gym episode and free its session. Episodes idle for a day are also removed. Use this when an episode is done.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['sessionId'],
			properties: { sessionId: SESSION_ID },
		},
		async handler(args) {
			try {
				const out = await closeGym(args);
				return {
					content: [{ type: 'text', text: out.closed ? `Episode ${out.sessionId} closed.` : `Episode ${out.sessionId} was already closed.` }],
					structuredContent: out,
				};
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_from_image',
		title: 'Reconstruct Three.js Scene from Image',
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
		description:
			'Reconstruct a three-live scene script from a reference image (a data:image/png, jpeg or webp base64 URI, or an https ' +
			'URL) with a vision model, automatic sandbox and spatial-linter repair, and optional closed-loop visual refinement ' +
			'(visualTurns 0-3: REFERENCE | RENDER | OVERLAY critique passes). Returns the script and, by default, the comparison ' +
			'sheet. Save the result with scene_forge_compile. Takes 30-180 seconds. Use this to turn a photo, sketch or mockup into an editable scene.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['image'],
			properties: {
				image: { type: 'string', minLength: 12, maxLength: MAX_IMAGE_REF_CHARS, pattern: '^(data:image/(png|jpeg|webp);base64,|https://)', description: 'data:image base64 URI or https:// URL.' },
				prompt: { type: 'string', maxLength: 1200, description: "Instructions, e.g. 'Focus on the desk and lamp, make the lamp grabbable'." },
				maxRepairs: { type: 'integer', minimum: 0, maximum: 4, default: 1, description: 'Error and warning repair turns after the first draft.' },
				visualTurns: { type: 'integer', minimum: 0, maximum: 3, default: 0, description: 'Closed-loop visual critique passes after it compiles.' },
				includeContactSheet: { type: 'boolean', default: true, description: 'Attach the final comparison sheet PNG.' },
				includeQuadView: { type: 'boolean', default: true, description: 'With visualTurns, also send a 4-up depth check each turn.' },
				priors: { type: 'object', description: 'Metric spatial priors in world meters (+Y up): { floorY?, camera?: { eye, target, fovDeg? }, planes?, objects? }.' },
			},
		},
		async handler(args, auth) {
			try {
				await forgeLimit(auth);
				return stripFiles(await proxy('three_live_from_image', { ...args, image: await inlineDataUri(args.image) }));
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'three_live_bake_textures',
		title: 'Bake AI Textures into a Texture Pack',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
		description:
			'Generate the AI textures a scene asks for (mesh.userData.xr = { material: { preset, prompt, size: 256 | 512 | 1024, ' +
			'seed } }) with an image model and save them in a texture pack. ' +
			'Returns a preset-vs-AI comparison image, the bake report and the pack URL; pass that URL as texturePackUrl to ' +
			'three_live_render, three_live_convert, three_live_validate or three_live_sim. Use this when geometry and presets look right, as the last step.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['code'],
			properties: {
				code: CODE,
				only: { type: 'array', items: { type: 'string', maxLength: 80 }, maxItems: 32, description: 'Only generate textures for these node names.' },
				force: { type: 'boolean', default: false, description: 'Regenerate textures the pack already has (bump seed instead to keep the old one).' },
				texturePack: { ...TEXTURE_PACK, description: 'An existing pack to extend (entries it already has are reused).' },
				texturePackUrl: { ...TEXTURE_PACK_URL, description: 'URL of an existing pack to extend.' },
			},
		},
		async handler(args, auth) {
			try {
				await forgeLimit(auth);
				const res = await proxy('three_live_bake_textures', await resolvePack({ ...args, code: cleanCode(args.code) }), { uploadFiles: true });
				const pack = res.files.find((f) => f.name.endsWith('.json'));
				if (pack && !res.isError) res.structuredContent.texturePackUrl = pack.url;
				return stripFiles(res);
			} catch (err) {
				return failure(err);
			}
		},
	},
];
