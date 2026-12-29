import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

const SRC = join(import.meta.dirname, '..', 'src');
const manifest = JSON.parse(readFileSync(join(SRC, 'manifest.json'), 'utf8'));

it('asks only for the permissions it uses', () => {
	assert.deepEqual([...manifest.permissions].sort(), ['alarms', 'contextMenus', 'notifications', 'storage']);
	assert.deepEqual(manifest.host_permissions, ['https://three.ws/*']);
	assert.equal(manifest.content_scripts, undefined);
});

it('allows no remote code, only the wasm the meshopt decoder needs', () => {
	assert.equal(manifest.content_security_policy.extension_pages, "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'");
});

it('fits the Chrome field limits', () => {
	assert.ok(manifest.name.length <= 75);
	assert.ok(manifest.short_name.length <= 12);
	assert.ok(manifest.description.length <= 132);
});

it('names only files that exist', () => {
	const files = [
		manifest.background.service_worker,
		manifest.action.default_popup,
		manifest.options_page,
		...Object.values(manifest.icons),
		...Object.values(manifest.action.default_icon),
	];
	for (const file of files) assert.ok(existsSync(join(SRC, file)), file);
});
