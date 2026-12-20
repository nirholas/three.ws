// Spotlight: saved Anatomy designs the owner picks to show in the "Featured
// cutaways" row next to the sourced rocket cutaways (./index.js).
//
// They are not featured designs. They stay in the database at their own
// permalink, keep their own text (trade names included), and are not checked
// against a sources document. So they never get the "Sourced cutaway" badge,
// the Sources button, or Grok narration from verified facts. The page labels
// them "Featured".
//
// To add one, put its id here. The newest pick goes first. A design that has
// been deleted, or a database that is down, just drops it from the row.

import { loadDesign } from '../service.js';

export const SPOTLIGHT = [
	// Two-stage catch tour built for the Flight 16 launch window, 2026-12-20.
	{ id: 'd5d73d46-341f-4586-b2ec-2ec254936a35', addedAt: '2026-12-20' },
];

/** The gallery card fields for one saved design. Pure. */
export function spotlightCard(design) {
	return {
		id: design.id,
		title: design.title,
		subtitle: design.subtitle,
		stats: design.stats,
		createdAt: design.createdAt,
		views: design.views || 0,
		// Rendered from the design itself, so it follows any later edit.
		ogImage: `/api/anatomy-og?id=${design.id}`,
		verified: false,
	};
}

/**
 * The spotlight designs that load, as gallery cards, in SPOTLIGHT order.
 * `load` is injectable for tests.
 */
export async function spotlightList({ load = loadDesign, entries = SPOTLIGHT } = {}) {
	const loaded = await Promise.all(entries.map((e) => load(e.id).catch(() => null)));
	return loaded.filter((d) => d?.id && !d.featured).map(spotlightCard);
}
