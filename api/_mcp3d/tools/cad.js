// cad_generate / cad_rebuild: parametric CAD for agents.
//
// The same pipeline as three.ws/cad (api/_lib/cad/service.js): a model writes
// a build123d program, the OpenCascade kernel builds it in the cad-forge
// sandbox, kernel errors go back for repair, and the part is saved with STEP,
// STL, GLB and drawing files plus a permalink. cad_rebuild re-runs a saved
// program at new dimension values, or builds a program the caller edited, with
// no model involved. cad_generate also takes photos of an object and can make a
// multi-piece colored object instead of one solid part.
//
// Both answer synchronously. A design usually lands in 20-90 s; agents whose
// MCP client enforces a short per-call timeout should raise it for this tool.

import { CadForgeError, SYNC_BUDGET_MS } from '../../_lib/cad/forge.js';
import { buildEdited, cleanRequest, createDesign, loadParent, rebuildVariant } from '../../_lib/cad/service.js';
import { buildSpatialArtifact } from '../../_lib/spatial-mcp.js';
import { limits } from '../../_lib/rate-limit.js';
import { MAX_CODE_LEN } from '../../../src/cad/params.js';

// The same buckets as POST /api/cad, keyed by the MCP principal: a signed-in
// caller runs these operator-funded, and one design is up to four model calls
// plus kernel builds, so the server-wide mcpUser ceiling is far too loose.
function rateKey(auth) {
	return auth?.userId || auth?.rateKey || 'anon';
}

async function limit(limiter, key) {
	const rl = await limiter(key);
	if (rl.success) return;
	const retryAfter = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1000));
	throw new CadForgeError('rate_limited', `CAD Forge rate limit reached. Retry in ${retryAfter} s.`, 429, { retry_after: retryAfter });
}

function failure(err) {
	const known = err instanceof CadForgeError;
	const message = known ? err.message : 'CAD Forge could not finish this part. Try again.';
	const kernel = known && err.code === 'design_failed' ? err.detail?.lastError : known && (err.code === 'rebuild_failed' || err.code === 'build_failed') ? err.detail : null;
	return {
		content: [{ type: 'text', text: kernel ? `${message}\nLast kernel error: ${kernel.message}${kernel.line ? ` (line ${kernel.line})` : ''}` : message }],
		structuredContent: {
			error: true,
			code: known ? err.code : 'internal_error',
			message,
			...(kernel ? { kernelError: kernel } : {}),
			...(known && err.code === 'rate_limited' ? { retry_after: err.detail?.retry_after } : {}),
		},
		isError: true,
	};
}

function summarizeParams(params) {
	return params.map((p) => `${p.name} = ${p.value} ${p.unit === 'count' ? '' : p.unit} (${p.label}, ${p.min}..${p.max})`.replace(/\s+\(/, ' (')).join('\n');
}

function sizeLine(metrics) {
	const [x, y, z] = metrics.size_mm;
	return `${x} x ${y} x ${z} mm, ${(metrics.volume_mm3 / 1000).toFixed(2)} cm3, ${metrics.solids} solid${metrics.solids === 1 ? '' : 's'}`;
}

export const toolDefs = [
	{
		name: 'cad_generate',
		title: 'Generate a parametric CAD part (STEP, STL, GLB)',
		annotations: {
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: true,
		},
		description:
			'Turn a description, or one to four photos of an object, into real parametric CAD: an editable build123d (OpenCascade) program that the ' +
			'geometry kernel has accepted, saved with STEP (for Fusion, SolidWorks, FreeCAD, Onshape), STL (for 3D printing), ' +
			'GLB (web and AR, true scale in metres) and an SVG drawing sheet, plus a public page with dimension sliders. ' +
			'Use it for brackets, enclosures, mounts, gears, knobs, clips, adapters and other functional parts with real ' +
			'dimensions. Set form to "object" (the default with image_urls) for an everyday object made of several named, colored ' +
			'pieces, such as a lamp or a chair. Use text_to_3d instead for characters, animals and organic models. Name the key sizes in millimetres and how ' +
			'the part mounts. Pass parent_id (and optionally values) to refine an existing design; to build a program you edited yourself, use cad_rebuild with code. Takes 20-90 seconds.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				prompt: { type: 'string', maxLength: 600, description: 'The part or object to make, or the change to make when refining. Include key dimensions in mm. Required unless image_urls is given.' },
				image_urls: {
					type: 'array',
					items: { type: 'string', format: 'uri' },
					minItems: 1,
					maxItems: 4,
					description: 'One to four public https photos of the same object to rebuild. One whole object on a plain background works best.',
				},
				form: { type: 'string', enum: ['part', 'object'], description: 'part: one manufacturable solid (default). object: several named, colored pieces (default with image_urls).' },
				parent_id: { type: 'string', format: 'uuid', description: 'Refine this existing CAD Forge design instead of starting fresh.' },
				values: {
					type: 'object',
					additionalProperties: { type: 'number' },
					description: 'With parent_id: the parent parameter values to start the refinement from, e.g. {"WIDTH": 90}.',
				},
			},
		},
		async handler(args, auth) {
			try {
				const request = cleanRequest({ prompt: args.prompt, images: args.image_urls, form: args.form });
				await limit(limits.cadForgeIp, rateKey(auth));
				await limit(() => limits.cadForgeGlobal(), 'global');
				const parent = await loadParent(args.parent_id);
				const { design, attempts, reading } = await createDesign({
					...request,
					parent,
					values: args.values,
					user: auth?.userId ? { id: auth.userId } : null,
					budgetMs: SYNC_BUDGET_MS,
				});
				const spatial = buildSpatialArtifact({ glbUrl: design.files.glb, kind: 'model', viewerUrl: design.url, title: design.title });
				return {
					content: [
						{
							type: 'text',
							text:
								`${design.title}: ${sizeLine(design.metrics)}. Built on the kernel in ${attempts} attempt${attempts === 1 ? '' : 's'}.\n` +
								`Page with sliders: ${design.url}\nSTEP: ${design.files.step}\nSTL: ${design.files.stl}\nGLB: ${design.files.glb}` +
								(design.files.drawing_svg ? `\nDrawing: ${design.files.drawing_svg}` : '') +
								(design.params.length ? `\nParameters (change with cad_rebuild):\n${summarizeParams(design.params)}` : '') +
								(design.metrics.floating?.length ? `\nNot connected to the rest: ${design.metrics.floating.join(', ')}` : '') +
								(reading ? `\nSeen in the photos: ${reading.subject} (${reading.parts.map((p) => p.name).join(', ')})` : '') +
								(design.adjustments.length ? `\nKernel adjustments: ${design.adjustments.join('; ')}` : ''),
						},
					],
					structuredContent: {
						id: design.id,
						title: design.title,
						summary: design.summary,
						form: design.form,
						url: design.url,
						files: design.files,
						metrics: design.metrics,
						params: design.params.map(({ line: _l, ...p }) => p),
						adjustments: design.adjustments,
						code: design.code,
						spatial,
					},
				};
			} catch (err) {
				return failure(err);
			}
		},
	},
	{
		name: 'cad_rebuild',
		title: 'Rebuild a CAD part with new dimensions or an edited program',
		annotations: {
			readOnlyHint: false,
			destructiveHint: false,
			idempotentHint: false,
			openWorldHint: false,
		},
		description:
			'Rebuild a CAD Forge design (from cad_generate) at new parameter values, e.g. {"WIDTH": 120, "WALL": 3}. Runs the ' +
			"design's own program on the OpenCascade kernel with no model involved, so the result is exact and repeatable. " +
			'Values are clamped to each parameter\'s range. Or pass code: the design\'s program after you edited it, which is built as it is and ' +
			'saved as a new design linked to this one; a kernel error comes back with its line so you can fix it. Returns fresh STEP, STL, GLB and drawing files and a link to this ' +
			'configuration. Identical values return the cached build instantly. Use this to change the dimensions of an existing ' +
			'cad_generate design without regenerating it; for a different shape call cad_generate with parent_id instead.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['id'],
			properties: {
				id: { type: 'string', format: 'uuid', description: 'The design id returned by cad_generate.' },
				values: {
					type: 'object',
					additionalProperties: { type: 'number' },
					minProperties: 1,
					description: 'Parameter values by name, e.g. {"WIDTH": 120}. Ignored when code is given.',
				},
				code: {
					type: 'string',
					maxLength: MAX_CODE_LEN,
					description: 'The complete edited build123d program. It may import only build123d, bd_warehouse, math, itertools and functools, and must assign the finished shape to result.',
				},
			},
		},
		async handler(args, auth) {
			try {
				if (args.code == null && args.values == null) {
					throw new CadForgeError('bad_request', 'Pass values to change dimensions, or code to build an edited program.', 400);
				}
				if (args.code != null) {
					await limit(limits.cadRebuildIp, rateKey(auth));
					const parent = await loadParent(args.id);
					const { design } = await buildEdited({ code: args.code, parent, user: auth?.userId ? { id: auth.userId } : null });
					return {
						content: [
							{
								type: 'text',
								text:
									`${design.title}: ${sizeLine(design.metrics)}. Your program built and was saved as a new design.\n` +
									(design.metrics.floating?.length ? `Not connected to the rest: ${design.metrics.floating.join(', ')}\n` : '') +
									`Page: ${design.url}\nSTEP: ${design.files.step}\nSTL: ${design.files.stl}\nGLB: ${design.files.glb}`,
							},
						],
						structuredContent: { id: design.id, url: design.url, form: design.form, files: design.files, metrics: design.metrics, params: design.params.map(({ line: _l, ...p }) => p), cached: false },
					};
				}
				const { variant, cached, design } = await rebuildVariant({
					id: args.id,
					values: args.values,
					beforeBuild: () => limit(limits.cadRebuildIp, rateKey(auth)),
				});
				return {
					content: [
						{
							type: 'text',
							text:
								`${design.title} at ${Object.entries(variant.values).map(([k, v]) => `${k}=${v}`).join(', ')}: ${sizeLine(variant.metrics)}${cached ? ' (cached)' : ''}.\n` +
								`Page: ${variant.url}\nSTEP: ${variant.files.step}\nSTL: ${variant.files.stl}\nGLB: ${variant.files.glb}`,
						},
					],
					structuredContent: { id: design.id, key: variant.key, url: variant.url, values: variant.values, files: variant.files, metrics: variant.metrics, cached },
				};
			} catch (err) {
				return failure(err);
			}
		},
	},
];
