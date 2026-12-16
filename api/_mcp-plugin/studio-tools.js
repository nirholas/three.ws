// The 3D guide, the open-licence 3D library, model checks and sign language.

import { getCatalogItem, searchCatalog } from '../_lib/asset-catalog.js';
import { snippetFor } from '../_lib/asset-snippets.js';
import { env } from '../_lib/env.js';
import { FetchModelError, fetchModel } from '../_lib/fetch-model.js';
import { inspectModel, suggestOptimizations } from '../_lib/model-inspect.js';
import { analyzeMesh } from '../_lib/print/analyze.js';
import { MeshIoError, loadMeshFromUrl } from '../_lib/print/mesh-io.js';
import { compile, readParams } from '../sign.js';
import { SIGNABLE_WORDS } from '../../src/sign-dictionary.js';
import { checkPromptSafety } from '../_mcp-studio/safety.js';
import { B, N, PluginToolError, T, clean, input, int, list, num, obj, source, str, suitable } from './kit.js';

const MODEL_URL = str('Public https link to a .glb or .gltf file.', { format: 'uri', maxLength: 2048, pattern: '^https://' });
export const MOODS = ['neutral', 'happy', 'excited', 'thinking', 'concerned', 'sad'];

// Only the props carry a verified CC0 licence. The catalog's characters come from
// a third party that does not allow redistribution, and its motion clips have no
// recorded licence, so neither is ever offered here.
const isOpenProp = (item) => item?.kind === 'object' && item.license === 'CC0';

async function openProp(id) {
	const item = await source('3D library', () => getCatalogItem(id.trim()));
	if (!isOpenProp(item)) throw new PluginToolError(`The library has no model with the id "${clean(id, 60)}". Search with search_3d_models first.`);
	return item;
}

async function remoteModel(url) {
	try {
		return await fetchModel(url);
	} catch (err) {
		if (err instanceof FetchModelError) throw new PluginToolError('That model could not be opened. It must be a public https link to a .glb or .gltf file, and not too large.');
		throw err;
	}
}

const proxied = (glb) => `${env.APP_ORIGIN}/api/glb?src=${encodeURIComponent(glb)}`;
const modelRow = (i) => ({ id: i.id, title: clean(i.title, 80), categories: (i.categories || []).slice(0, 4), size_mb: i.bytes ? Number((i.bytes / 1_048_576).toFixed(1)) : null, license: i.license });

export const STUDIO_TOOLS = [
	{
		name: 'speak_as_guide',
		title: 'Speak as the 3D guide',
		widget: 'guide',
		openWorld: false,
		status: ['Waking the guide…', 'The guide is speaking'],
		description:
			'Use this when the user asks for the 3D guide, a robot or an animated character to say, present or explain something. Pass the exact words. The robot appears in the conversation, shows the words in a speech bubble and moves its mouth and face to match. There is no sound.',
		inputSchema: input(
			{
				text: str('The exact words the guide says, up to 400 characters.', { minLength: 1, maxLength: 400 }),
				mood: { type: 'string', enum: MOODS, default: 'neutral', description: 'The expression to show.' },
			},
			['text'],
		),
		outputSchema: obj({ view: { type: 'string' }, guide: obj({ mood: T, line: T }) }),
		async run({ text, mood }) {
			if (!checkPromptSafety(text).allowed) throw new PluginToolError('The guide is suitable for ages 13 and up and cannot say that. Try different words.');
			const line = text.replace(/\s+/g, ' ').trim();
			return { data: { view: 'speech', guide: { mood, line } }, text: 'The guide is saying it now.' };
		},
	},
	{
		name: 'search_3d_models',
		title: 'Search 3D models',
		openWorld: false,
		status: ['Searching the 3D library…', 'Models found'],
		description:
			'Use this when the user wants a ready-made 3D object such as a chair, lamp or tool for a game, website or scene. Searches about 500 objects that are in the public domain (CC0). Show one with view_3d_model. It does not create new models.',
		inputSchema: input({ query: str('What to look for, for example "wooden chair".', { minLength: 1, maxLength: 80 }), limit: int('How many results, 1 to 20.', 1, 20, 8) }, ['query']),
		outputSchema: obj({ total: N, models: list(obj({ id: T, title: T, categories: list(T), size_mb: N, license: T })) }),
		async run({ query, limit }) {
			const r = await source('3D library', () => searchCatalog({ q: query.trim(), kind: 'object', limit }));
			if (r.degraded && !r.items.length) throw new PluginToolError('The 3D library is not available right now. Try again in a minute.');
			const models = r.items.filter((i) => isOpenProp(i) && suitable(i.title)).map(modelRow);
			return {
				data: { total: num(r.matched, 0), models },
				text: models.length ? `${r.matched} models match.\n${models.map((m) => `${m.title} (id ${m.id})`).join('\n')}` : 'No model matches that. Try one broader word.',
			};
		},
	},
	{
		name: 'view_3d_model',
		title: 'View a 3D model',
		widget: 'model',
		openWorld: false,
		status: ['Opening the model…', 'Model ready'],
		description: 'Use this when the user wants to see one model from search_3d_models. Shows it in the conversation, where it can be turned, zoomed and downloaded.',
		inputSchema: input({ id: str('Model id from search_3d_models, for example "object:ArmChair_01".', { minLength: 3, maxLength: 120 }) }, ['id']),
		outputSchema: obj({ id: T, title: T, license: T, size_mb: N, model_url: T }),
		async run({ id }) {
			const item = await openProp(id);
			const row = modelRow(item);
			return {
				data: { id: row.id, title: row.title, license: row.license, size_mb: row.size_mb, model_url: proxied(item.url) },
				text: `${row.title}, ${row.size_mb} MB, public domain (CC0). Download: ${proxied(item.url)}`,
			};
		},
	},
	{
		name: 'get_3d_model_code',
		title: 'Get 3D model code',
		openWorld: false,
		status: ['Writing the code…', 'Code ready'],
		description: 'Use this when the user wants to put a model from search_3d_models on a website. Returns working code for a web component, three.js or React.',
		inputSchema: input(
			{ id: str('Model id from search_3d_models.', { minLength: 3, maxLength: 120 }), framework: { type: 'string', enum: ['model-viewer', 'three', 'react'], default: 'model-viewer', description: 'Which kind of code to return.' } },
			['id'],
		),
		outputSchema: obj({ title: T, framework: T, language: T, code: { type: 'string' }, license: T }),
		async run({ id, framework }) {
			const item = await openProp(id);
			const s = snippetFor(item, framework, env.APP_ORIGIN);
			if (!s) throw new PluginToolError('That kind of code is not available for this model.');
			return { data: { title: clean(item.title, 80), framework: s.framework, language: s.language, code: s.code, license: item.license }, text: `\`\`\`${s.language}\n${s.code}\n\`\`\`` };
		},
	},
	{
		name: 'inspect_3d_model',
		title: 'Inspect a 3D model',
		status: ['Inspecting the model…', 'Inspection finished'],
		description: 'Use this when the user has a public link to a GLB or glTF file and wants to know what is in it or how to make it smaller. Returns triangle, material, texture and animation counts with suggestions. The file is read once and not kept.',
		inputSchema: input({ url: MODEL_URL }, ['url']),
		outputSchema: obj({ size_mb: N, triangles: N, vertices: N, meshes: N, materials: N, textures: N, animations: N, suggestions: list(obj({ importance: T, suggestion: T })) }),
		async run({ url }) {
			const { bytes } = await source('The model', () => remoteModel(url), 25_000);
			let info;
			try {
				info = await inspectModel(bytes, { fileSize: bytes.byteLength });
			} catch {
				throw new PluginToolError('That file is not a readable GLB or glTF model.');
			}
			const c = info.counts || info;
			const data = {
				size_mb: Number((bytes.byteLength / 1_048_576).toFixed(2)),
				triangles: num(c.totalTriangles ?? c.triangles, 0),
				vertices: num(c.totalVertices ?? c.vertices, 0),
				meshes: num(c.meshes, 0),
				materials: num(c.materials, 0),
				textures: num(c.textures, 0),
				animations: num(c.animations, 0),
				suggestions: suggestOptimizations(info).slice(0, 6).map((s) => ({ importance: clean(s.severity, 20), suggestion: clean(String(s.message).replace(/\s*\u2014\s*/g, ': '), 300) })),
			};
			return { data, text: `${data.size_mb} MB, ${data.triangles} triangles, ${data.materials} materials, ${data.textures} textures.\n${data.suggestions.map((s) => `- ${s.suggestion}`).join('\n')}` };
		},
	},
	{
		name: 'check_3d_print',
		title: 'Check for 3D printing',
		status: ['Measuring the model…', 'Print check finished'],
		description: 'Use this when the user has a public link to a GLB file and asks whether it can be 3D printed. Measures whether it is a closed solid, how many separate parts it has and the smallest height that keeps its detail, and gives a score from 0 to 100 with the reasons. It does not order a print.',
		inputSchema: input({ url: MODEL_URL }, ['url']),
		outputSchema: obj({ printable: B, score: N, closed_solid: B, separate_parts: N, smallest_resin_height_mm: N, smallest_nylon_height_mm: N, reasons: list(T) }),
		async run({ url }) {
			const report = await source(
				'The print check',
				async () => {
					try {
						return await analyzeMesh(await loadMeshFromUrl(url), { sourceUrl: url });
					} catch (err) {
						if (err instanceof MeshIoError) throw new PluginToolError('That model could not be measured. It must be a public https link to a .glb file with solid geometry, and not too large.');
						throw err;
					}
				},
				30_000,
			);
			return printResult(report);
		},
	},
	{
		name: 'show_sign_language',
		title: 'Show signs for words',
		openWorld: false,
		status: ['Looking up the signs…', 'Signs ready'],
		description:
			'Use this when the user asks how words are signed in American Sign Language. Describes the hand shape and movement for each word it knows, spells other words letter by letter, and links to a 3D performance. It signs word by word and is not a translation into ASL grammar.',
		inputSchema: input({ text: str('English words to sign, up to 120 characters.', { minLength: 1, maxLength: 120 }) }, ['text']),
		outputSchema: obj({ words: list(obj({ word: T, has_sign: B, how: T })), seconds: N, watch_url: T }),
		async run({ text }) {
			const params = readParams({ text, format: 'timeline' });
			const u = compile(params, env.APP_ORIGIN);
			if (!u?.timeline?.length) throw new PluginToolError('There is nothing to sign in that text. Use letters or whole words.');
			const words = u.timeline.map((s) => ({ word: clean(s.word, 40), has_sign: Boolean(s.signed), how: s.signed ? clean(s.gloss, 240) : `Spell ${(s.letters || []).map((l) => l.letter).join('-') || s.word}` }));
			return {
				data: { words, seconds: num(u.duration, 1), watch_url: `${env.APP_ORIGIN}/sign-language?text=${encodeURIComponent(text)}` },
				text: words.map((w) => `${w.word}: ${w.how}`).join('\n'),
			};
		},
	},
	{
		name: 'list_signs',
		title: 'List known signs',
		openWorld: false,
		status: ['Listing signs…', 'Signs listed'],
		description: 'Use this when the user asks which English words the sign language tool has a real sign for.',
		inputSchema: input({ starts_with: str('Optional first letters to narrow the list.', { maxLength: 20 }) }),
		outputSchema: obj({ words: list(T), total: N }),
		async run({ starts_with }) {
			const q = (starts_with || '').trim().toUpperCase();
			const words = [...SIGNABLE_WORDS].map((w) => String(w).toUpperCase()).filter((w) => w.startsWith(q)).sort();
			return { data: { words: words.slice(0, 200), total: words.length }, text: words.length ? words.slice(0, 200).join(', ') : 'No known sign starts with those letters.' };
		},
	},
];

/** The print report a person can use, from the mesh analyser's measurements. */
export function printResult(report) {
	const score = num(report.score, 0);
	const height = report.recommended_min_height_mm || {};
	const reasons = (report.deductions || []).map((d) => clean(d.detail, 240)).filter(Boolean).slice(0, 8);
	const data = {
		printable: score === null ? null : Boolean(report.watertight) && score >= 60,
		score,
		closed_solid: typeof report.watertight === 'boolean' ? report.watertight : null,
		separate_parts: num(report.shells, 0),
		smallest_resin_height_mm: num(height.resin),
		smallest_nylon_height_mm: num(height.sls_nylon),
		reasons,
	};
	const verdict = data.printable ? 'This model can be printed' : 'This model needs repair before printing';
	return { data, text: `${verdict}. Printability ${data.score ?? 'unknown'} out of 100.\n${reasons.map((r) => `- ${r}`).join('\n')}`.trim() };
}
