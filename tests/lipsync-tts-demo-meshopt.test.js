// /demos/lipsync-tts never showed its avatar: /avatars/default.glb is
// meshopt-compressed (EXT_meshopt_compression is in extensionsRequired), and
// the page loaded it with a bare GLTFLoader that had no meshopt decoder, so
// every load failed with "setMeshoptDecoder must be called before loading
// compressed files" and the lip sync demo had no face to move. The page must
// load through the shared loader (src/loaders/gltf.js), which wires the
// Meshopt, Draco and KTX2 decoders.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const page = readFileSync(new URL('public/demos/lipsync-tts.html', ROOT), 'utf8');

function glbJson(path) {
	const b = readFileSync(new URL(path, ROOT));
	const len = b.readUInt32LE(12);
	return JSON.parse(b.subarray(20, 20 + len).toString('utf8'));
}

describe('lipsync TTS demo avatar loading', () => {
	it('the avatar it loads requires the meshopt decoder', () => {
		expect(page).toContain("'/avatars/default.glb'");
		expect(glbJson('public/avatars/default.glb').extensionsRequired).toContain('EXT_meshopt_compression');
	});

	it('loads the avatar through the shared loader that wires the meshopt decoder', () => {
		expect(page).toMatch(/import \{ gltfLoader \} from '\/src\/loaders\/gltf\.js'/);
		expect(page).toMatch(/gltfLoader\(renderer\)\.load\('\/avatars\/default\.glb'/);
		expect(page).not.toMatch(/new GLTFLoader\(\)/);
	});
});
