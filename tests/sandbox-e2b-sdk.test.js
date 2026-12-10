// The real E2B SDK (no mock) must load in the installed dependency tree. The
// sandbox's e2b backend imports it at execution time, so a resolution failure
// here means every E2B execution fails in production even though the unit
// tests in sandbox-e2b.test.js (which mock the SDK) pass. Regression: e2b's
// @connectrpc/connect needs @bufbuild/protobuf ^2 and was resolving the 1.x
// copy livekit-client hoists, which has no './wire' export.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

// Directory of the package that `specifier` resolves to from `fromDir`, found by
// path rather than by resolving its package.json, which `exports` may hide.
function packageDir(specifier, fromDir) {
	const entry = require.resolve(specifier, fromDir ? { paths: [fromDir] } : undefined);
	const marker = `node_modules/${specifier}/`;
	return entry.slice(0, entry.lastIndexOf(marker) + marker.length);
}

describe('e2b SDK in the installed tree', () => {
	it('imports and exposes Sandbox', async () => {
		const sdk = await import('e2b');
		expect(typeof sdk.Sandbox).toBe('function');
		expect(typeof sdk.Sandbox.create).toBe('function');
	});

	it('resolves @bufbuild/protobuf 2.x from @connectrpc/connect', () => {
		const connectDir = packageDir('@connectrpc/connect', packageDir('e2b'));
		const protobufDir = packageDir('@bufbuild/protobuf', connectDir);
		expect(JSON.parse(readFileSync(join(protobufDir, 'package.json'), 'utf8')).version).toMatch(/^2\./);
	});
});
