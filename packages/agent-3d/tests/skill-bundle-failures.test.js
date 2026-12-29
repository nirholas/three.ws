// What a skill author sees when a bundle is incomplete or its names do not line
// up, as described in docs/tutorials/custom-skill.md: which missing file stops
// the install, which one only drops a part, and what reaches a handler.

import { describe, it, expect, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn(async (_uri, _tool, args) => ({ ok: true, args })));
vi.mock('../src/skills/sandbox-host.js', () => ({ getHost: () => ({ invoke }) }));

import { SkillRegistry } from '../src/skills/index.js';
import { Runtime } from '../src/runtime/index.js';

const URI = 'https://skills.example.com/weather/';

const FILES = {
	'manifest.json': JSON.stringify({ spec: 'skill/0.1', name: 'weather', version: '1.0.0' }),
	'SKILL.md': 'Use get_weather for weather questions.',
	'tools.json': JSON.stringify({
		tools: [
			{
				name: 'get_weather',
				input_schema: {
					type: 'object',
					properties: { city: { type: 'string' }, units: { type: 'string', enum: ['celsius', 'fahrenheit'] } },
					required: ['city'],
				},
			},
		],
	}),
	'handlers.js': 'export async function get_weather(args) { return args; }',
};

function registryWithout(missing) {
	return new SkillRegistry({
		fetchFn: async (url) => {
			const file = String(url).slice(URI.length);
			return file === missing ? new Response('', { status: 404 }) : new Response(FILES[file]);
		},
	});
}

const toolNames = (reg) => reg.allTools().map((t) => t.name);

describe('a skill bundle with one file missing', () => {
	it('manifest.json: the install rejects', async () => {
		const reg = registryWithout('manifest.json');
		await expect(reg.install({ uri: URI })).rejects.toThrow(/manifest\.json \(404\)/);
		expect(toolNames(reg)).toEqual([]);
	});

	it('tools.json: the skill installs with no tools and no error', async () => {
		const reg = registryWithout('tools.json');
		await reg.install({ uri: URI });
		expect(toolNames(reg)).toEqual([]);
	});

	it('SKILL.md: the tool is registered without instructions', async () => {
		const reg = registryWithout('SKILL.md');
		await reg.install({ uri: URI });
		expect(toolNames(reg)).toEqual(['get_weather']);
		expect(reg.systemPrompt()).toBe('');
	});

	it('handlers.js: the tool is registered and every call fails', async () => {
		const reg = registryWithout('handlers.js');
		const skill = await reg.install({ uri: URI });
		expect(toolNames(reg)).toEqual(['get_weather']);
		await expect(skill.invoke('get_weather', { city: 'Oslo' }, {})).rejects.toThrow(/no handler source/);
	});
});

describe('skill tool input', () => {
	it('reaches the handler as the model sent it, unchecked against input_schema', async () => {
		const skills = registryWithout(null);
		await skills.install({ uri: URI });
		const runtime = {
			skills,
			skillAccess: async () => ({ allowed: true }),
			_context: () => ({}),
		};
		for (const input of [{ city: 42, units: 'kelvin', extra: 1 }, {}]) {
			const out = await Runtime.prototype._dispatchTool.call(runtime, { name: 'get_weather', input });
			expect(out.args).toEqual(input);
		}
	});
});
