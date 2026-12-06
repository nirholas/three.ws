// Every link to an avatar page names the avatar by its id. /avatars/:x serves
// avatar-page.html, which reads GET /api/avatars/:x, and that route answers 404
// for anything but a UUID: a slug is only unique per owner (unique (owner_id,
// slug) in schema.sql), so it cannot name an avatar on its own.
// Regression (2026-12-06): My creations, the sidebar's recent list, the field
// faces and the splat avatar creator's "Open" link all built /avatars/<slug>,
// so each one opened "Avatar not found" (scripts/splat-avatar-e2e.mjs, and
// https://three.ws/api/avatars/<a public slug> answering 404 in production).
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function sources(dir) {
	const out = [];
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) out.push(...sources(path));
		else if (/\.(js|mjs)$/.test(name)) out.push(path);
	}
	return out;
}

describe('avatar page links', () => {
	it('never build /avatars/<slug>', () => {
		const offenders = [];
		for (const file of sources(join(ROOT, 'src'))) {
			readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
				if (/\/avatars\/\$\{[^}]*\bslug\b/.test(line)) offenders.push(`${relative(ROOT, file)}:${i + 1}`);
			});
		}
		expect(offenders).toEqual([]);
	});
});
