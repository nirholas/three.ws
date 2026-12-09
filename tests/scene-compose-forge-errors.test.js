// /compose forges a prop from a prompt (src/scene-compose.js startForge). A
// signed-out visitor gets 401 sign_in_required from POST /api/forge, and the red
// banner read "Forge failed: sign_in_required" because the page threw the bare
// `error` code. Failures must go through the shared Forge error map
// (src/forge-errors.js) so every code reads as a sentence.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeForgeError } from '../src/forge-errors.js';

const src = readFileSync(join(import.meta.dirname, '..', 'src', 'scene-compose.js'), 'utf8');

describe('/compose forge errors', () => {
	it('builds the banner from the shared Forge error map', () => {
		expect(src).toMatch(/from '\.\/forge-errors\.js'/);
		expect(src).toContain('forgeErrorFromResponse(res.status, data)');
		expect(src).toContain('forgeJobFailedError(data.error)');
		expect(src).not.toMatch(/throw new Error\(data\.error \|\|/);
		expect(src).not.toMatch(/showForgeError\(`(Forge failed|Error): \$\{err\.message\}`\)/);
	});

	it('turns sign_in_required into a sentence, never the code', () => {
		const d = describeForgeError({ status: 401, body: { error: 'sign_in_required' } });
		expect(d.message).not.toContain('sign_in_required');
		expect(d.message.length).toBeGreaterThan(20);
	});
});
