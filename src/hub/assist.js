// What the docked assistant may open from the Hub. The pane itself is the
// desktop's (src/desktop/assistant); this module only builds the list of
// destinations it is told about. Pure, so tests/hub.test.js can pin it.
//
// The chat API caps the system prompt at 2000 characters, so the list cannot
// carry all 100+ destinations. Every domain's start page goes first (those
// always fit), then one more destination per domain per round, so whatever is
// cut off is cut evenly rather than dropping whole domains.

import { DOMAINS, groupsFor, pathOnly } from './domains.js';
import { isFramablePath } from './tabs.js';

const ID_OK = /^[\w/.-]+$/;
const DESC_MAX = 56;
const ROUNDS = 3;

function shortDesc(desc) {
	// Menu descriptions use a sentence, a colon or a lone symbol between spaces as their first break.
	const d = String(desc || '').split(/[.:;(]| - | [^\x00-\x7f] /)[0].trim();
	return d.length > DESC_MAX ? `${d.slice(0, DESC_MAX - 3).trimEnd()}...` : d;
}

/** [{ id, title, desc, href, icon }] in the order the assistant should learn them. */
export function assistantApps(catalog) {
	const perDomain = DOMAINS.map((d) => {
		const items = groupsFor(catalog, d.id).flatMap((g) => g.items);
		const start = items.find((it) => pathOnly(it.href) === d.start);
		const rest = items.filter((it) => it !== start && !it.advanced);
		return { d, picks: [start, ...rest].filter(Boolean) };
	});
	const out = [];
	const seen = new Set();
	for (let round = 0; round < ROUNDS; round++) {
		for (const { d, picks } of perDomain) {
			const it = picks[round];
			if (!it) continue;
			const id = pathOnly(it.href).slice(1);
			if (!ID_OK.test(id) || seen.has(id) || !isFramablePath(it.href)) continue;
			seen.add(id);
			out.push({ id, title: it.title, desc: shortDesc(it.desc), href: pathOnly(it.href), icon: d.icon });
		}
	}
	return out;
}
