// /forge's landing state is a prompt box, an engine picker and a feed of cards.
// None of that needs a 3D engine or a wallet SDK, yet measured on 2026-12-07
// against production the page's first load carried 599 KB of gzipped script,
// and two vendor chunks were most of the excess:
//
//   three-core (182 KB gzipped): src/forge-refine.js statically imported
//   GLTFLoader, GLTFExporter and the mesh-refine passes, all of which run only
//   when someone presses a Refine preset on a finished model.
//
//   solana (100 KB gzipped, @solana/web3.js and spl-token): src/forge.js
//   statically imported src/wallet.js, which side-effect imports the Solana
//   Mobile boot module, whose wallet class statically imports PublicKey.
//
// Both now load on demand. This pins it for every module script the page
// ships, and for the forge-studio copy of Refine.

import path from 'node:path';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { staticChainsTo, staticImportsOf } from '../scripts/lib/static-import-graph.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

// Packages the landing state never needs. three-stdlib and @google/model-viewer
// are included so a later regression through a sibling package is caught too.
const HEAVY = (spec) =>
	spec === 'three' ||
	spec.startsWith('three/') ||
	spec === 'three-stdlib' ||
	spec.startsWith('@solana/') ||
	spec.startsWith('@solana-mobile/') ||
	spec === 'ethers' ||
	spec.startsWith('ethers/') ||
	spec === '@google/model-viewer';

function moduleScripts(page) {
	const html = readFileSync(path.join(ROOT, page), 'utf8');
	return [...html.matchAll(/<script\b[^>]*type="module"[^>]*\bsrc="\/(src\/[^"]+)"/g)].map((m) => m[1]);
}

describe('/forge first load', () => {
	const entries = moduleScripts('pages/forge.html');

	it('finds the page module scripts', () => {
		expect(entries).toContain('src/forge.js');
		expect(entries).toContain('src/forge-refine.js');
		expect(entries.length).toBeGreaterThan(10);
	});

	it('never statically imports three.js, a wallet SDK or model-viewer', () => {
		const chains = entries.flatMap((e) => staticChainsTo(ROOT, e, HEAVY)).map((c) => c.join(' -> '));
		expect(chains).toEqual([]);
	});

	it('forge-studio loads the same Refine module, which never statically imports three.js', () => {
		expect(moduleScripts('pages/forge-studio.html')).toContain('src/forge-refine.js');
		const chains = staticChainsTo(ROOT, 'src/forge-refine.js', HEAVY).map((c) => c.join(' -> '));
		expect(chains).toEqual([]);
	});

	it('still reaches the wallet and the Refine engine through dynamic imports', () => {
		const forge = readFileSync(path.join(ROOT, 'src/forge.js'), 'utf8');
		expect(staticImportsOf(forge)).not.toContain('./wallet.js');
		const lazyWallet = readFileSync(path.join(ROOT, 'src/forge-wallet-lazy.js'), 'utf8');
		expect(lazyWallet).toContain("import('./wallet.js')");
		const engine = readFileSync(path.join(ROOT, 'src/shared/refine-engine.js'), 'utf8');
		expect(engine).toContain("import('three/addons/loaders/GLTFLoader.js')");
		expect(engine).toContain("import('./mesh-refine.js')");
	});
});
