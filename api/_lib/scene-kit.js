// Scene kit: one idea in, a set of matching 3D objects out (docs/scene-kit.md).
//
// This module is the pure half of the feature: the brainstorm (an LLM call led
// by Nemotron on NVIDIA NIM, strictly validated), the moderation of the idea on
// the same NemoGuard path chat uses, the per-object Forge prompt, the time
// estimate, the ground-plane layout, the OpenUSD stage that references every
// object, and the Blender script that imports them at the same layout. The
// HTTP surface is api/scene-kit.js; the objects themselves are generated one at
// a time by the Forge batch queue (api/forge-batch.js, kind 'kit').

import { z } from 'zod';
import { llmComplete, NVIDIA_NEMOTRON_MODEL } from './llm.js';
import { classifyContentSafety, guardKey } from './chat-guardrails.js';

export const MIN_OBJECTS = 4;
export const MAX_OBJECTS = 12;
export const DEFAULT_OBJECTS = 8;
export const IDEA_MAX = 300;
export const STYLE_MAX = 240;
export const NAME_MAX = 60;
export const PROMPT_MAX = 400;
// /api/forge refuses a prompt over 1000 characters.
export const FORGE_PROMPT_MAX = 1000;
export const SIZE_MIN_M = 0.02;
export const SIZE_MAX_M = 30;

export class SceneKitError extends Error {
	constructor(status, code, message, extra = {}) {
		super(message);
		this.name = 'SceneKitError';
		this.status = status;
		this.code = code;
		Object.assign(this, extra);
	}
}

const squash = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// ── The idea ─────────────────────────────────────────────────────────────────

/** The visitor's idea and object count, cleaned, or a SceneKitError. */
export function readIdea(body) {
	const idea = squash(body?.idea);
	if (idea.length < 3) throw new SceneKitError(400, 'invalid_idea', 'Describe the scene in a few words, for example "a cozy wizard study".');
	if (idea.length > IDEA_MAX) throw new SceneKitError(400, 'invalid_idea', `Keep the idea under ${IDEA_MAX} characters.`);
	const raw = body?.count == null || body.count === '' ? DEFAULT_OBJECTS : Number(body.count);
	if (!Number.isInteger(raw) || raw < MIN_OBJECTS || raw > MAX_OBJECTS) {
		throw new SceneKitError(400, 'invalid_count', `Ask for between ${MIN_OBJECTS} and ${MAX_OBJECTS} objects.`);
	}
	return { idea, count: raw };
}

/**
 * Moderate the idea with NemoGuard content safety, the classifier chat runs on
 * every visitor turn. Like chat it fails open when the classifier is down or
 * unconfigured: `checked: false` says so. Every object prompt is screened again
 * by the Forge batch before anything is generated.
 */
export async function moderateIdea(idea, { classify = classifyContentSafety, key = guardKey(), timeoutMs = 4000 } = {}) {
	if (!key) return { checked: false, flagged: false, reason: 'unconfigured' };
	try {
		const verdict = await classify({ user: idea }, { key, timeoutMs });
		return { checked: true, flagged: !!verdict.flagged, categories: verdict.categories || [], model: verdict.model };
	} catch (err) {
		return { checked: false, flagged: false, reason: err?.message || 'classifier unavailable' };
	}
}

// ── The brainstorm ───────────────────────────────────────────────────────────

export const BRAINSTORM_SYSTEM = `You plan 3D scene kits. Given a scene idea, list the distinct physical objects a 3D artist would model to build that scene, plus one shared visual style line.

Reply with ONLY a JSON object, no prose and no code fences:
{"style": "...", "objects": [{"name": "...", "prompt": "...", "size_m": 1.2}]}

Rules:
- "style": one line under 200 characters naming the shared look (era, palette, materials, rendering style) so every object matches. Do not name artists or brands.
- "objects": exactly the number of objects asked for, each a single standalone physical object that can be modeled on its own: furniture, props, plants, vehicles, set pieces. No rooms, floors, walls, skies, landscapes, lighting or effects. No two objects the same.
- "name": a short noun phrase, 2 to 5 words, Title Case.
- "prompt": one sentence of 8 to 40 words describing only that object for a text-to-3D generator: its shape, parts, materials and colors. One object, nothing around it, no background, no scene. Do not repeat the style line.
- "size_m": the object's longest real-world dimension in meters, a number between 0.02 and 30.`;

function brainstormUser(idea, count, previousError) {
	const ask = `Scene idea: ${idea}\nNumber of objects: ${count}`;
	if (!previousError) return ask;
	return `${ask}\n\nYour previous reply was rejected: ${previousError}\nReply again with only the JSON object, following every rule.`;
}

const ObjectSchema = z.object({
	name: z.string().transform(squash).pipe(z.string().min(2, 'an object name is empty').max(NAME_MAX, `an object name is over ${NAME_MAX} characters`)),
	prompt: z.string().transform(squash).pipe(z.string().min(10, 'an object prompt is too short').max(PROMPT_MAX, `an object prompt is over ${PROMPT_MAX} characters`)),
	size_m: z.coerce.number().refine(Number.isFinite, 'size_m must be a number').pipe(
		z.number().min(SIZE_MIN_M, `size_m must be at least ${SIZE_MIN_M}`).max(SIZE_MAX_M, `size_m must be at most ${SIZE_MAX_M}`),
	),
});

const KitSchema = z.object({
	style: z.string().transform(squash).pipe(z.string().min(3, 'the style line is empty').max(STYLE_MAX, `the style line is over ${STYLE_MAX} characters`)),
	objects: z.array(z.unknown()),
});

/** Pull the first JSON object out of a model reply (it may wrap it in fences or prose). */
export function extractJson(text) {
	const raw = String(text ?? '').trim();
	if (!raw) return null;
	const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const body = fenced ? fenced[1] : raw;
	const start = body.indexOf('{');
	const end = body.lastIndexOf('}');
	if (start === -1 || end <= start) return null;
	try {
		return JSON.parse(body.slice(start, end + 1));
	} catch {
		return null;
	}
}

const dedupeKey = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Validate a brainstorm reply strictly. Objects that fail the schema or repeat
 * an earlier name or prompt are dropped; the kit is refused (with a reason the
 * retry can quote) when fewer than MIN_OBJECTS survive. Never adds an object.
 * Returns { ok: true, style, objects, dropped } or { ok: false, error }.
 */
export function parseProposals(text, { count = DEFAULT_OBJECTS } = {}) {
	const json = extractJson(text);
	if (!json) return { ok: false, error: 'the reply was not a JSON object' };
	const kit = KitSchema.safeParse(json);
	if (!kit.success) return { ok: false, error: kit.error.issues.map((i) => i.message).join('; ') };
	const seenNames = new Set();
	const seenPrompts = new Set();
	const objects = [];
	const dropped = [];
	for (const raw of kit.data.objects) {
		const parsed = ObjectSchema.safeParse(raw);
		if (!parsed.success) {
			dropped.push({ reason: parsed.error.issues[0]?.message || 'invalid object' });
			continue;
		}
		const o = parsed.data;
		const n = dedupeKey(o.name);
		const p = dedupeKey(o.prompt);
		if (seenNames.has(n) || seenPrompts.has(p)) {
			dropped.push({ name: o.name, reason: 'duplicate' });
			continue;
		}
		seenNames.add(n);
		seenPrompts.add(p);
		objects.push({ name: o.name, prompt: o.prompt, size_m: Math.round(o.size_m * 1000) / 1000 });
	}
	if (objects.length < MIN_OBJECTS) {
		const why = dropped.length ? ` (${dropped.length} dropped: ${[...new Set(dropped.map((d) => d.reason))].join(', ')})` : '';
		return { ok: false, error: `only ${objects.length} valid, distinct objects; at least ${MIN_OBJECTS} are needed${why}` };
	}
	return { ok: true, style: kit.data.style, objects: objects.slice(0, count), dropped };
}

/**
 * Brainstorm a kit. The chain leads with Nemotron on NVIDIA NIM and falls back
 * through the platform's free LLM chain (api/_lib/llm.js); a rung whose reply
 * fails validation is skipped like an unreachable one. When every rung fails
 * validation the whole chain is asked once more with the validation error, and
 * after that the request fails: no object is ever invented.
 */
export async function brainstorm(
	{ idea, count = DEFAULT_OBJECTS, userId = null },
	{ complete = llmComplete, moderate = moderateIdea, timeoutMs = 45_000 } = {},
) {
	const moderation = await moderate(idea);
	if (moderation.flagged) {
		throw new SceneKitError(422, 'unsafe_idea', 'That idea cannot be turned into a kit. Try a different scene.', {
			categories: moderation.categories || [],
		});
	}
	let lastError = null;
	const attempts = [];
	for (let round = 0; round < 2; round++) {
		let parsed = null;
		let roundError = null;
		try {
			const out = await complete({
				system: BRAINSTORM_SYSTEM,
				user: brainstormUser(idea, count, lastError),
				maxTokens: 2200,
				preferNvidia: true,
				nvidiaModel: NVIDIA_NEMOTRON_MODEL,
				task: 'scene-kit',
				timeoutMs,
				track: userId ? { userId, feature: 'scene_kit' } : null,
				accept: (text) => {
					const p = parseProposals(text, { count });
					if (!p.ok) roundError = p.error;
					return p.ok;
				},
			});
			parsed = parseProposals(out.text, { count });
			attempts.push({ provider: out.provider, model: out.model, ok: parsed.ok });
			if (parsed.ok) {
				return {
					idea,
					style: parsed.style,
					objects: parsed.objects,
					dropped: parsed.dropped.length,
					provider: out.provider,
					model: out.model,
					nvidia: out.provider === 'nvidia',
					moderation: { checked: moderation.checked, model: moderation.model || null },
					attempts,
				};
			}
			lastError = parsed.error;
		} catch (err) {
			if (err instanceof SceneKitError) throw err;
			if (err?.code === 'daily_spend_cap_exceeded') throw new SceneKitError(429, 'spend_cap', err.message);
			lastError = roundError || err?.message || 'no model answered';
			attempts.push({ error: lastError });
		}
	}
	throw new SceneKitError(
		502,
		'brainstorm_failed',
		'No model returned a usable list of objects. Try again, or reword the idea so it names a place or a theme.',
		{ detail: lastError, attempts },
	);
}

// ── Objects for the Forge ────────────────────────────────────────────────────

/** The full Forge prompt for one object: its own description plus the shared style. */
export function kitPrompt(object, style) {
	const own = squash(object?.prompt).replace(/[.\s]+$/, '');
	const look = squash(style).replace(/[.\s]+$/, '');
	const text = look ? `${own}. Style: ${look}.` : `${own}.`;
	return text.slice(0, FORGE_PROMPT_MAX);
}

/** A file-safe, unique slug per object name (stage prim names and file names). */
export function slugs(names) {
	const used = new Map();
	return names.map((name) => {
		let base = String(name || 'object')
			.toLowerCase()
			.normalize('NFKD')
			.replace(/\p{M}+/gu, '')
			.replace(/[^a-z0-9]+/g, '_')
			.replace(/^_+|_+$/g, '')
			.slice(0, 40);
		if (!base) base = 'object';
		if (/^[0-9]/.test(base)) base = `o_${base}`;
		const n = (used.get(base) || 0) + 1;
		used.set(base, n);
		return n === 1 ? base : `${base}_${n}`;
	});
}

// ── Time estimate ────────────────────────────────────────────────────────────

/**
 * An honest estimate for a kit of `count` objects. Objects run one at a time,
 * so each costs a full job: the slower of the measured median Forge job and
 * the image rung's current spacing. Before the first object, whatever wait the
 * reference line already holds (people in line, a provider's stated wait). The
 * basis of each number is returned so the page can say where it came from.
 */
export function kitEstimate({ count, rate, job }) {
	const intervalMs = Math.max(1000, Number(rate?.intervalMs) || 0);
	const jobMs = Math.max(1000, Number(job?.ms) || 0);
	const perObjectMs = Math.max(intervalMs, jobMs);
	const waitAheadMs = Math.max(0, Number(rate?.waitAheadMs) || 0);
	const totalMs = waitAheadMs + count * perObjectMs;
	return {
		count,
		seconds: Math.ceil(totalMs / 1000),
		per_object_seconds: Math.ceil(perObjectMs / 1000),
		wait_ahead_seconds: Math.ceil(waitAheadMs / 1000),
		image_interval_seconds: Math.ceil(intervalMs / 1000),
		job_seconds: Math.ceil(jobMs / 1000),
		people_waiting: Number(rate?.depth) || 0,
		basis: { image_rate: rate?.basis || 'published', job: job?.basis || 'published', job_samples: job?.samples || 0 },
	};
}

// ── Layout ───────────────────────────────────────────────────────────────────

/**
 * Lay the objects out on a ground plane, in meters, Z up, centered on the
 * origin: rows of roughly equal width, each object in a square cell as wide as
 * its size hint (its longest dimension) plus a gap. Returns one { x, y } per
 * object plus the extent of the plane that holds them.
 */
export function layoutKit(sizes) {
	const n = sizes.length;
	if (!n) return { positions: [], width: 0, depth: 0 };
	const sorted = [...sizes].sort((a, b) => a - b);
	const median = sorted[Math.floor(n / 2)];
	const gap = Math.max(0.25, median * 0.35);
	const cells = sizes.map((s) => s + gap);
	const area = cells.reduce((a, c) => a + c * c, 0);
	const targetWidth = Math.max(Math.max(...cells), Math.sqrt(area) * 1.15);
	const rows = [];
	let row = { items: [], width: 0, depth: 0 };
	sizes.forEach((s, i) => {
		const c = cells[i];
		if (row.items.length && row.width + c > targetWidth) {
			rows.push(row);
			row = { items: [], width: 0, depth: 0 };
		}
		row.items.push({ i, c, s });
		row.width += c;
		row.depth = Math.max(row.depth, c);
	});
	rows.push(row);
	const width = Math.max(...rows.map((r) => r.width));
	const depth = rows.reduce((a, r) => a + r.depth, 0);
	const positions = new Array(n);
	let y = depth / 2;
	for (const r of rows) {
		let x = -r.width / 2;
		const cy = y - r.depth / 2;
		for (const { i, c } of r.items) {
			positions[i] = { x: round3(x + c / 2), y: round3(cy) };
			x += c;
		}
		y -= r.depth;
	}
	return { positions, width: round3(width + gap), depth: round3(depth + gap) };
}

const round3 = (v) => Math.round(v * 1000) / 1000;

// ── Delivery: the OpenUSD stage ──────────────────────────────────────────────

const usdString = (s) => JSON.stringify(String(s ?? ''));
const usdNum = (v) => {
	const n = round3(Number(v) || 0);
	return Number.isInteger(n) ? `${n}.0` : String(n);
};

/**
 * The scene stage: one Xform per finished object, referencing that object's
 * own asset (objects/<slug>/asset.usd, the usd-export worker's package, already
 * Z-up meters, scaled to its size hint and standing at its origin), translated
 * to its place on a ground plane with a collider and a physics scene. Objects
 * that failed are listed in the layer metadata and in a comment, by name.
 */
export function composeStage({ idea, style, objects }) {
	const placed = objects.filter((o) => o.ok);
	const failed = objects.filter((o) => !o.ok);
	const layout = layoutKit(objects.map((o) => o.size_m));
	const halfW = usdNum(Math.max(1, layout.width) / 2);
	const halfD = usdNum(Math.max(1, layout.depth) / 2);
	const lines = [];
	lines.push('#usda 1.0');
	lines.push('(');
	lines.push('    defaultPrim = "Kit"');
	lines.push('    metersPerUnit = 1');
	lines.push('    upAxis = "Z"');
	lines.push(`    doc = ${usdString(`three.ws scene kit: ${idea}`)}`);
	lines.push('    customLayerData = {');
	lines.push(`        string "threews:idea" = ${usdString(idea)}`);
	lines.push(`        string "threews:style" = ${usdString(style)}`);
	lines.push(`        int "threews:objects" = ${objects.length}`);
	lines.push(`        string[] "threews:failed" = [${failed.map((o) => usdString(o.name)).join(', ')}]`);
	lines.push('    }');
	lines.push(')');
	lines.push('');
	for (const o of failed) lines.push(`# Not generated: ${String(o.name).replace(/[\r\n]+/g, ' ')}${o.error ? ` (${String(o.error).replace(/[\r\n]+/g, ' ')})` : ''}`);
	if (failed.length) lines.push('');
	lines.push('def Xform "Kit" (');
	lines.push('    kind = "assembly"');
	lines.push(')');
	lines.push('{');
	lines.push('    def PhysicsScene "PhysicsScene"');
	lines.push('    {');
	lines.push('        vector3f physics:gravityDirection = (0, 0, -1)');
	lines.push('        float physics:gravityMagnitude = 9.81');
	lines.push('    }');
	lines.push('');
	lines.push('    def Mesh "Ground" (');
	lines.push('        prepend apiSchemas = ["PhysicsCollisionAPI"]');
	lines.push('    )');
	lines.push('    {');
	lines.push(`        float3[] extent = [(-${halfW}, -${halfD}, 0), (${halfW}, ${halfD}, 0)]`);
	lines.push('        int[] faceVertexCounts = [4]');
	lines.push('        int[] faceVertexIndices = [0, 1, 2, 3]');
	lines.push('        normal3f[] normals = [(0, 0, 1), (0, 0, 1), (0, 0, 1), (0, 0, 1)] (');
	lines.push('            interpolation = "vertex"');
	lines.push('        )');
	lines.push(`        point3f[] points = [(-${halfW}, -${halfD}, 0), (${halfW}, -${halfD}, 0), (${halfW}, ${halfD}, 0), (-${halfW}, ${halfD}, 0)]`);
	lines.push('        color3f[] primvars:displayColor = [(0.42, 0.44, 0.46)]');
	lines.push('        uniform token subdivisionScheme = "none"');
	lines.push('        uniform bool doubleSided = 1');
	lines.push('    }');
	objects.forEach((o, i) => {
		if (!o.ok) return;
		const p = layout.positions[i];
		lines.push('');
		// No type here: the referenced asset brings its own (Xform, or SkelRoot
		// for a rigged model), and an opinion in this layer would override it.
		lines.push(`    def ${usdString(o.slug)} (`);
		lines.push('        kind = "component"');
		lines.push(`        prepend references = @./objects/${o.slug}/asset.usd@`);
		lines.push('        customData = {');
		lines.push(`            string "threews:name" = ${usdString(o.name)}`);
		lines.push(`            double "threews:size_m" = ${usdNum(o.size_m)}`);
		if (o.creation_id) lines.push(`            string "threews:creation_id" = ${usdString(o.creation_id)}`);
		lines.push('        }');
		lines.push('    )');
		lines.push('    {');
		lines.push(`        double3 xformOp:translate = (${usdNum(p.x)}, ${usdNum(p.y)}, 0)`);
		lines.push('        uniform token[] xformOpOrder = ["xformOp:translate"]');
		lines.push('    }');
	});
	lines.push('}');
	lines.push('');
	return { usda: lines.join('\n'), layout, placed: placed.length, failed: failed.map((o) => o.name) };
}

// ── Delivery: the Blender script ─────────────────────────────────────────────

const pyString = (s) => JSON.stringify(String(s ?? ''));

/**
 * A Blender (4.2+) Python script that imports every finished object from
 * models/<slug>.glb next to it (downloading from the kit's URL when the file
 * is missing), scales it to its size hint, and stands it on the ground at the
 * same layout as the OpenUSD stage, in a collection named after the kit.
 */
export function blenderScript({ idea, style, objects }) {
	const layout = layoutKit(objects.map((o) => o.size_m));
	const rows = objects
		.map((o, i) => (o.ok ? { o, p: layout.positions[i] } : null))
		.filter(Boolean)
		.map(
			({ o, p }) =>
				`    {"name": ${pyString(o.name)}, "slug": ${pyString(o.slug)}, "size_m": ${usdNum(o.size_m)}, "x": ${usdNum(p.x)}, "y": ${usdNum(p.y)}, "url": ${pyString(o.glb_url || '')}},`,
		);
	const failed = objects.filter((o) => !o.ok).map((o) => `    ${pyString(o.name)},`);
	return `# three.ws scene kit importer, generated for:
#   ${String(idea).replace(/[\r\n]+/g, ' ')}
# Style: ${String(style).replace(/[\r\n]+/g, ' ')}
#
# Run inside Blender 4.2 or newer:
#   blender --python import_kit.py
# or open it in the Text Editor and press Run Script. It imports each model from
# models/<slug>.glb next to this file (or downloads it when the file is missing),
# scales it so its longest side matches the kit's size hint in meters, and stands
# it on the ground at the same place as in scene.usda. Docs: https://three.ws/docs/scene-kit

import os
import urllib.request

import bpy
from mathutils import Vector

KIT_NAME = ${pyString(`Kit: ${String(idea).slice(0, 50)}`)}
OBJECTS = [
${rows.join('\n')}
]
NOT_GENERATED = [
${failed.join('\n')}
]
GROUND = (${usdNum(Math.max(1, layout.width))}, ${usdNum(Math.max(1, layout.depth))})

HERE = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.getcwd()


def model_path(entry):
    local = os.path.join(HERE, "models", entry["slug"] + ".glb")
    if os.path.isfile(local):
        return local
    if not entry["url"]:
        raise FileNotFoundError(local)
    os.makedirs(os.path.dirname(local), exist_ok=True)
    with urllib.request.urlopen(entry["url"], timeout=120) as res, open(local, "wb") as out:
        out.write(res.read())
    return local


def world_bounds(objs):
    lo = Vector((float("inf"),) * 3)
    hi = Vector((float("-inf"),) * 3)
    for ob in objs:
        if ob.type != "MESH":
            continue
        for corner in ob.bound_box:
            w = ob.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi


def import_entry(entry, collection):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=model_path(entry))
    new = [ob for ob in bpy.data.objects if ob not in before]
    root = bpy.data.objects.new(entry["name"], None)
    root.empty_display_type = "PLAIN_AXES"
    collection.objects.link(root)
    for ob in new:
        for c in list(ob.users_collection):
            c.objects.unlink(ob)
        collection.objects.link(ob)
        if ob.parent is None:
            ob.parent = root
    bpy.context.view_layer.update()
    lo, hi = world_bounds(new)
    if lo.x == float("inf"):
        raise ValueError(entry["name"] + " has no mesh")
    longest = max(hi - lo)
    scale = entry["size_m"] / longest if longest > 0 else 1.0
    center = (lo + hi) / 2
    root.scale = (scale, scale, scale)
    root.location = (entry["x"] - center.x * scale, entry["y"] - center.y * scale, -lo.z * scale)
    root["threews_size_m"] = entry["size_m"]
    return root


def main():
    collection = bpy.data.collections.new(KIT_NAME)
    bpy.context.scene.collection.children.link(collection)
    bpy.ops.mesh.primitive_plane_add(size=1)
    ground = bpy.context.active_object
    ground.name = "Ground"
    ground.scale = (GROUND[0], GROUND[1], 1)
    for c in list(ground.users_collection):
        c.objects.unlink(ground)
    collection.objects.link(ground)
    imported, failed = [], []
    for entry in OBJECTS:
        try:
            imported.append(import_entry(entry, collection).name)
        except Exception as err:
            failed.append(entry["name"] + ": " + str(err))
    print("three.ws kit: imported %d of %d objects" % (len(imported), len(OBJECTS) + len(NOT_GENERATED)))
    for name in NOT_GENERATED:
        print("three.ws kit: not generated: " + name)
    for line in failed:
        print("three.ws kit: import failed: " + line)
    return imported, failed


main()
`;
}
