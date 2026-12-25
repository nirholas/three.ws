// Anatomy service: the operations every transport shares.
//
// api/anatomy.js (the /anatomy page) and the anatomy_* MCP tools both call
// these, so a machine written on the page and one published by an agent are
// the same record with the same permalink.

import { specNotes } from '../../../src/anatomy/joinery.js';
import { extractSpecJson, normalizeSpec, specStats } from '../../../src/anatomy/spec.js';
import { parseSpecText } from '../../../src/anatomy/stream.js';
import { OUTPUT_RULES, machineRequest, systemPrompt } from './guide.js';
import { streamSpec } from './writer.js';
import { anatomyStoreEnabled, getDesign, newDesignId, saveDesign } from './store.js';
import { featuredDesign } from './featured/index.js';

const SITE = process.env.PUBLIC_BASE_URL || 'https://three.ws';
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PROMPT_LEN = 600;
export const MAX_SPEC_BYTES = 400_000;

export class AnatomyError extends Error {
	constructor(code, message, status = 400, detail = null) {
		super(message);
		this.code = code;
		this.status = status;
		this.detail = detail;
	}
}

export function designUrl(id) {
	return `${SITE}/anatomy/${id}`;
}

export function publicDesign(design) {
	return { ...design, url: design.id ? designUrl(design.id) : null };
}

export function cleanPrompt(raw) {
	const prompt = String(raw ?? '')
		.replace(/^\s*\/anatomy\s+/i, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, MAX_PROMPT_LEN);
	if (prompt.length < 3) throw new AnatomyError('prompt_required', 'Describe the machine you want to see.', 400);
	return prompt;
}

// The writer's prompts live beside the guide so the browser (Grok on the
// visitor's own key, src/anatomy/grok.js) sends exactly what the server does.
export { systemPrompt, parseSpecText };

function specSize(spec) {
	return Buffer.byteLength(JSON.stringify(spec), 'utf8');
}

async function persist({ spec, prompt, source, model, user }) {
	const design = {
		id: newDesignId(),
		title: spec.title,
		subtitle: spec.subtitle,
		prompt,
		spec,
		stats: specStats(spec),
		source,
		model,
		userId: user?.id ?? null,
	};
	const saved = await saveDesign(design);
	if (saved) return publicDesign(saved);
	// Storage off or a failed write: the visitor still gets their machine, it
	// just has no permalink. The page says so instead of showing a dead link.
	const { userId: _omit, ...rest } = design;
	return publicDesign({ ...rest, id: null, views: 0, creatorUsername: null, createdAt: new Date().toISOString() });
}

/**
 * Write a machine with Claude, streaming it as it is written. Events:
 *   { type: 'stage', stage: 'writing' | 'repairing' | 'saving' }
 *   { type: 'delta', text }      raw model text, to render progressively
 *   { type: 'reset' }            discard the text so far (a rung died mid-way)
 * Returns { design, warnings }.
 */
export async function generateDesign({ prompt, user = null, onEvent = () => {} }) {
	const system = systemPrompt();
	const messages = [{ role: 'user', content: machineRequest(prompt) }];
	const track = { userId: user?.id ?? null };

	onEvent({ type: 'stage', stage: 'writing' });
	let written = await streamSpec({
		system,
		messages,
		track,
		onDelta: (text) => onEvent({ type: 'delta', text }),
		onReset: () => onEvent({ type: 'reset' }),
	});

	let parsed;
	try {
		parsed = parseSpecText(written.text);
	} catch (err) {
		// One repair round: show the model exactly what failed and ask for the
		// whole object again. The client discards the first attempt.
		onEvent({ type: 'stage', stage: 'repairing', reason: err.message });
		onEvent({ type: 'reset' });
		const truncated = written.stopReason === 'max_tokens' || written.stopReason === 'length';
		const fix = truncated
			? 'Your answer was cut off before the JSON closed. Write the complete spec again, more compactly: fewer, well-chosen parts (use repeat and parent hierarchies instead of listing copies) and shorter descriptions, so it fits.'
			: `Your answer could not be used: ${err.message} Write the complete spec again as one valid JSON object.`;
		written = await streamSpec({
			system,
			messages: [...messages, { role: 'assistant', content: written.text.slice(0, 60_000) || '{}' }, { role: 'user', content: `${fix}\n\n${OUTPUT_RULES}` }],
			track,
			onDelta: (text) => onEvent({ type: 'delta', text }),
			onReset: () => onEvent({ type: 'reset' }),
		});
		try {
			parsed = parseSpecText(written.text);
		} catch (again) {
			throw new AnatomyError('spec_failed', 'The model could not produce a working machine for that. Try rephrasing it, or name a specific machine.', 502, again.message);
		}
	}

	if (specSize(parsed.spec) > MAX_SPEC_BYTES) throw new AnatomyError('spec_too_large', 'That machine came out too large to save. Try a narrower request.', 422);
	onEvent({ type: 'stage', stage: 'saving' });
	const design = await persist({ spec: parsed.spec, prompt, source: 'generated', model: written.model ? `${written.provider}:${written.model}` : null, user });
	return { design, warnings: parsed.warnings };
}

// A machine Grok wrote in the visitor's browser on their own xAI key is
// published with the model that wrote it, so the page can credit Grok. The
// claim is self-reported (the server never sees the key or the call), so it
// only ever names a Grok model id and changes nothing but the credit.
const GROK_WRITER_RE = /^grok-[a-z0-9][a-z0-9.-]{0,47}$/;

export function grokWriter(raw) {
	const model = String(raw ?? '').trim().toLowerCase();
	return GROK_WRITER_RE.test(model) ? model : null;
}

/**
 * Save a spec an agent wrote itself (the anatomy skill, MCP), or one Grok wrote
 * in the browser (writer: a Grok model id). No model call.
 * Returns { design, warnings }.
 */
export async function publishDesign({ spec: raw, prompt = null, user = null, writer = null }) {
	let input = raw;
	if (typeof input === 'string') {
		input = extractSpecJson(input);
		if (!input) throw new AnatomyError('invalid_spec', 'spec must be a JSON object (or a string holding one).', 400);
	}
	let normalized;
	try {
		normalized = normalizeSpec(input);
	} catch (err) {
		throw new AnatomyError('invalid_spec', err.message, 400, err.warnings || null);
	}
	if (specSize(normalized.spec) > MAX_SPEC_BYTES) throw new AnatomyError('spec_too_large', `The spec is over ${MAX_SPEC_BYTES / 1000} KB after normalizing.`, 413);
	if (!anatomyStoreEnabled()) throw new AnatomyError('storage_unavailable', 'Publishing needs the database, which is not configured on this deployment.', 503);
	const cleanedPrompt = prompt ? String(prompt).replace(/\s+/g, ' ').trim().slice(0, MAX_PROMPT_LEN) || null : null;
	const grok = grokWriter(writer);
	const design = await persist({ spec: normalized.spec, prompt: cleanedPrompt, source: grok ? 'grok' : 'published', model: grok ? `xai:${grok}` : null, user });
	if (!design.id) throw new AnatomyError('storage_unavailable', 'The design could not be saved right now. Try again.', 503);
	// The spec is saved exactly as written; the notes tell its author what
	// would make it read as denser.
	return { design, warnings: [...normalized.warnings, ...specNotes(normalized.spec)] };
}

export async function loadDesign(id) {
	if (!UUID_RE.test(String(id || ''))) throw new AnatomyError('invalid_id', 'Malformed design id.', 400);
	// Featured designs live in the repo and load without the database.
	const featured = featuredDesign(id);
	if (featured) return publicDesign(featured);
	const design = await getDesign(String(id));
	if (!design) throw new AnatomyError('not_found', 'No machine with that id.', 404);
	return publicDesign(design);
}
