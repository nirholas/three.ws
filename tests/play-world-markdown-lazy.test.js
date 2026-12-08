// The /play world chunk (src/game/play-world.js, imported behind the intro
// card by play-entry.js) is the page's main-thread cost on a phone: about
// 2.2 MB of minified script that has to be parsed and run before the world
// can boot. The shared Markdown renderer (marked plus DOMPurify, about 89 KB
// minified) was part of it for one reason: a single NPC's scan report renders
// third-party Markdown, and that report only appears after a visitor walks up
// to the NPC, opens its panel and a scan finishes. Every visit paid for it.
//
// The renderer now loads when a scan starts. This pins it: nothing the
// world reaches by static import may pull in marked or DOMPurify.

import path from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { staticChainsTo, staticImportsOf } from '../scripts/lib/static-import-graph.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const isMarkdownLib = (spec) => spec === 'marked' || spec === 'dompurify';

describe('/play world chunk', () => {
	it('never statically imports the Markdown renderer', () => {
		const chains = staticChainsTo(ROOT, 'src/game/play-world.js', isMarkdownLib).map((c) => c.join(' -> '));
		expect(chains).toEqual([]);
	});

	it('still reaches the renderer through a dynamic import from the NPC that shows the report', () => {
		const dir = path.join(ROOT, 'src/game/npc');
		const loaders = readdirSync(dir)
			.filter((f) => f.endsWith('.js'))
			.map((f) => readFileSync(path.join(dir, f), 'utf8'))
			.filter((src) => src.includes("import('../../shared/markdown.js')"));
		expect(loaders.length).toBeGreaterThan(0);
		for (const src of loaders) expect(staticImportsOf(src)).not.toContain('../../shared/markdown.js');
	});
});
