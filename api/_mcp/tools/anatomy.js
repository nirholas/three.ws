// Anatomy over MCP: an agent builds an interactive 3D cutaway of a machine.
//
//   anatomy_spec_guide  the spec reference: how to write a machine as JSON
//   anatomy_publish     save a spec the agent wrote; returns the permalink
//   anatomy_get         one machine: parts, tour and (optionally) its spec
//   anatomy_search      featured and recently built machines
//
// The calling model writes the spec itself, exactly as the /anatomy agent
// skill does (.agents/skills/anatomy), so a build costs three.ws no model call:
// the guide here is the same text the server's own writer is prompted with
// (api/_lib/anatomy/guide.js), and anatomy_publish runs the same normalizer
// and store as POST /api/anatomy { action: "publish" } (api/_lib/anatomy/service.js).
// All four are free and keyless. Publishing is limited per caller (the MCP
// session where the host sends one, since every Grok user shares xAI's egress).

import { OUTPUT_RULES, SPEC_GUIDE } from '../../_lib/anatomy/guide.js';
import { AnatomyError, loadDesign, publishDesign } from '../../_lib/anatomy/service.js';
import { listDesigns } from '../../_lib/anatomy/store.js';
import { featuredList } from '../../_lib/anatomy/featured/index.js';
import { limits } from '../../_lib/rate-limit.js';

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const failure = (t) => ({ content: [{ type: 'text', text: t }], isError: true });

const WORKFLOW = `## Building a machine with these tools

1. Read this guide once per conversation.
2. Write the whole spec as one JSON object: title, subtitle, summary, view, parts, effects, flows, steps. Model the real machine: accurate proportions, the real moving parts in motion, effects where energy is released, flows along the real passages, and a tour of 5 to 10 steps that teaches how it works.
3. Call anatomy_publish with { spec, prompt } (prompt: what the person asked for). Pass model with your own model id (a Grok id shows the machine as Built by Grok).
4. Give the person the url it returns. It opens an interactive cutaway they can rotate, explode, cut open and tour, and it unfurls as a card when shared.
5. To change an existing machine, anatomy_get it with include_spec, edit the spec and publish it as a new machine.`;

function rateKey(auth, ctx) {
	return `mcp:${ctx?.caller || auth?.userId || auth?.rateKey || 'anonymous'}`;
}

function describeDesign(d) {
	const s = d.stats || {};
	const bits = [`${s.instances || s.parts || 0} parts`, s.moving ? `${s.moving} moving` : null, s.effects ? `${s.effects} effects` : null, s.flows ? `${s.flows} flows` : null, s.steps ? `${s.steps}-step tour` : null].filter(Boolean);
	return bits.join(', ');
}

function compactLine(d) {
	return `- ${d.title}${d.subtitle ? `: ${d.subtitle}` : ''} (${describeDesign(d)})\n  ${d.url || `https://three.ws/anatomy/${d.id}`}\n  id ${d.id}${d.source === 'grok' ? ' · built by Grok' : ''}`;
}

async function specGuide() {
	return text(`${SPEC_GUIDE}\n\n## Output\n\n${OUTPUT_RULES} When publishing through anatomy_publish, pass that object as the spec argument.\n\n${WORKFLOW}`);
}

async function publish(args, auth, _req, ctx) {
	const rl = await limits.anatomyPublishIp(rateKey(auth, ctx));
	if (!rl.success) return failure('Publishing too fast from this session. Wait a few minutes, then call anatomy_publish again with the same spec.');
	try {
		const { design, warnings } = await publishDesign({ spec: args.spec, prompt: args.prompt || null, writer: args.model || null, user: auth?.userId ? { id: auth.userId } : null });
		const lines = [
			`Published "${design.title}" (${describeDesign(design)}).`,
			`Open it: ${design.url}`,
			'Share that link with the person: it opens an interactive cutaway they can rotate, explode, section and tour, and unfurls as a card on X and in chat apps.',
		];
		if (warnings?.length) lines.push('', `${warnings.length} note${warnings.length === 1 ? '' : 's'} on the spec (values that were adjusted, and advice for a denser machine):`, ...warnings.slice(0, 12).map((w) => `- ${w}`));
		return {
			content: [{ type: 'text', text: lines.join('\n') }],
			structuredContent: { id: design.id, url: design.url, title: design.title, stats: design.stats, source: design.source, warnings: warnings || [] },
		};
	} catch (err) {
		if (err instanceof AnatomyError) {
			const detail = Array.isArray(err.detail) && err.detail.length ? `\n${err.detail.slice(0, 8).map((w) => `- ${w}`).join('\n')}` : '';
			const hint = err.code === 'invalid_spec' ? '\nFix the spec and call anatomy_publish again. anatomy_spec_guide has the full reference.' : '';
			return failure(`${err.message}${detail}${hint}`);
		}
		throw err;
	}
}

async function get(args) {
	let design;
	try {
		design = await loadDesign(args.id);
	} catch (err) {
		if (err instanceof AnatomyError) return failure(err.code === 'not_found' ? 'No machine with that id. anatomy_search lists the featured and recent ones.' : err.message);
		throw err;
	}
	const spec = design.spec;
	const lines = [
		`${design.title}${design.subtitle ? `: ${design.subtitle}` : ''}`,
		design.url,
		describeDesign(design),
		design.source === 'grok' ? `Built by Grok (${String(design.model || '').replace(/^xai:/, '')}).` : null,
		design.featured ? 'A featured cutaway: every figure in it is sourced at https://three.ws/docs/anatomy/rocket-engines-sources.' : null,
		'',
		spec.summary || null,
		'',
		'Parts (id: name, group):',
		...spec.parts.map((p) => `- ${p.id}: ${p.name || p.id}${p.group ? `, ${p.group}` : ''}${p.motion?.length ? ' (moves)' : ''}`),
	];
	if (spec.steps?.length) lines.push('', 'Tour:', ...spec.steps.map((s, i) => `${i + 1}. ${s.title}`));
	if (args.include_spec) lines.push('', 'Spec (edit it and pass it to anatomy_publish to build a new version):', JSON.stringify(spec));
	return text(lines.filter((l) => l !== null).join('\n'));
}

async function search(args) {
	const q = String(args.q || '').trim().slice(0, 80);
	const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 24);
	const needle = q.toLowerCase();
	const featured = featuredList().filter((d) => !needle || `${d.title} ${d.subtitle}`.toLowerCase().includes(needle));
	const recent = await listDesigns({ limit, q: q || undefined });
	if (!featured.length && !recent.length) {
		return text(q ? `No machine matches "${q}" yet. Build it: call anatomy_spec_guide, write the spec, then anatomy_publish.` : 'No machines are listed right now. Build one: call anatomy_spec_guide, write the spec, then anatomy_publish.');
	}
	const lines = [];
	if (featured.length) lines.push('Featured cutaways (hand-written, every figure sourced):', ...featured.map(compactLine), '');
	if (recent.length) lines.push(q ? `Built by people and agents, matching "${q}":` : 'Recently built by people and agents:', ...recent.map(compactLine));
	return text(lines.join('\n').trim());
}

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const toolDefs = [
	{
		name: 'anatomy_spec_guide',
		title: 'Anatomy spec guide',
		annotations: READ,
		description:
			'FREE, no account or payment. Use this before building an interactive 3D cutaway of a machine (an engine, reactor, pump, watch, turbine, rocket, anything with working parts). Returns the full Anatomy spec reference: parts and shapes, real motion (spin, oscillate, slider-crank, pulse), shader effects (flame, plasma, water, sparks and more), particle flows and the guided tour. Write the spec yourself following it, then call anatomy_publish.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		handler: specGuide,
	},
	{
		name: 'anatomy_publish',
		title: 'Publish an Anatomy machine',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
		description:
			'FREE, no account or payment. Use this to turn a machine spec you wrote (per anatomy_spec_guide) into a live interactive 3D cutaway at a permanent https://three.ws/anatomy/<id> link: parts move, effects render, and the person can rotate, explode, section and take the tour. Returns the link to share. The spec is normalized: a bad part becomes a warning instead of failing the whole machine. Each call publishes a new public machine.',
		inputSchema: {
			type: 'object',
			properties: {
				spec: {
					type: ['object', 'string'],
					description: 'The whole spec as a JSON object (or a string holding one): title, subtitle, summary, view, parts, effects, flows, steps.',
				},
				prompt: { type: 'string', maxLength: 600, description: 'What the person asked for, in their words. Shown on the page as "Asked for".' },
				model: { type: 'string', maxLength: 64, description: 'Your own model id, for example grok-4.20-0309-non-reasoning. With a Grok model id the page shows the machine as Built by Grok.' },
			},
			required: ['spec'],
			additionalProperties: false,
		},
		handler: publish,
	},
	{
		name: 'anatomy_get',
		title: 'Get an Anatomy machine',
		annotations: READ,
		description:
			'FREE, no account or payment. Use this to read one Anatomy machine by id: its link, summary, every part id and name, and the tour. Set include_spec to get the full JSON spec, to explain the machine in detail or to edit it and publish a new version with anatomy_publish.',
		inputSchema: {
			type: 'object',
			properties: {
				id: { type: 'string', pattern: '^[0-9a-fA-F-]{36}$', description: 'The machine id (the uuid in https://three.ws/anatomy/<id>).' },
				include_spec: { type: 'boolean', default: false, description: 'Also return the full spec JSON.' },
			},
			required: ['id'],
			additionalProperties: false,
		},
		handler: get,
	},
	{
		name: 'anatomy_search',
		title: 'Search Anatomy machines',
		annotations: READ,
		description:
			'FREE, no account or payment. Use this to find interactive 3D machine cutaways that already exist (featured, sourced rocket engines and everything people and agents have built), before building a new one. Returns titles, links and ids.',
		inputSchema: {
			type: 'object',
			properties: {
				q: { type: 'string', maxLength: 80, description: 'Words to look for in titles and prompts, for example "turbofan". Omit for the newest.' },
				limit: { type: 'integer', minimum: 1, maximum: 24, default: 10 },
			},
			additionalProperties: false,
		},
		handler: search,
	},
];

export const ANATOMY_TOOL_NAMES = toolDefs.map((t) => t.name);
