import { describe, expect, it } from 'vitest';
import { writeCad, writerRungs } from '../api/_lib/cad/writer.js';

// The general chat chain caps every provider at about 12 s, which is shorter
// than any free model needs to write a full build123d program or three-live
// scene script. A deployment with no NVIDIA or Groq key must still have a rung
// with a code-sized timeout, or CAD Forge and Scene Forge refuse every write.
describe('CAD/scene writer ladder', () => {
	it('keeps a keyless rung with a code-sized timeout when no key is set', () => {
		const rungs = writerRungs({});
		expect(rungs.length).toBeGreaterThan(0);
		const keyless = rungs.find((r) => !r.key);
		expect(keyless).toBeTruthy();
		expect(keyless.timeoutMs).toBeGreaterThanOrEqual(60_000);
		expect(keyless.model).toMatch(/:free$/);
	});

	it('puts keyed rungs ahead of the keyless one', () => {
		const rungs = writerRungs({ NVIDIA_API_KEY: 'k', GROQ_API_KEY: 'g' });
		expect(rungs[0].name).toBe('nvidia');
		expect(rungs.at(-1).key).toBeFalsy();
	});

	// NVIDIA ended kimi-k3 on 2026-10-15 (410 Gone) and the ladder kept asking it
	// first, so every program came from the weakest model behind it.
	it('does not ask a retired model, and has three NVIDIA models to fall back through', () => {
		const models = writerRungs({ NVIDIA_API_KEY: 'k' }).filter((r) => r.name === 'nvidia').map((r) => r.model);
		expect(models).not.toContain('moonshotai/kimi-k3');
		expect(new Set(models).size).toBe(3);
	});

	it('does not ask the same model twice when CAD_WRITER_MODEL names one already in the ladder', () => {
		const models = writerRungs({ NVIDIA_API_KEY: 'k', CAD_WRITER_MODEL: 'minimaxai/minimax-m3.1-flash' }).filter((r) => r.name === 'nvidia').map((r) => r.model);
		expect(models[0]).toBe('minimaxai/minimax-m3.1-flash');
		expect(new Set(models).size).toBe(models.length);
	});

	it('writes through the keyless rung without an authorization header', async () => {
		const calls = [];
		const fetchImpl = async (url, init) => {
			calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
			return new Response(JSON.stringify({ choices: [{ message: { content: 'scene.add(box)' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
		};
		const out = await writeCad({ system: 's', user: 'u', env: {}, fetchImpl, deadline: Date.now() + 120_000 });
		expect(out.text).toBe('scene.add(box)');
		expect(calls).toHaveLength(1);
		expect(calls[0].headers.authorization).toBeUndefined();
		expect(calls[0].body.reasoning).toEqual({ enabled: false });
	});
});
