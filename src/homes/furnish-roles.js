// What goes in each kind of room, shared by the buyer page (layout) and the
// builder CLI (resolving a model per role from the catalog, with Forge filling
// the gaps). Sizes are real-world metres: models are scaled to them, so an
// asset of any native scale lands at the right size.
//
// `place` says where a piece prefers to sit:
//   wall           flush against a wall, front facing into the room
//   headboard      like wall, but the long side runs out from the wall (a bed)
//   center         clear of the walls, in the middle of the free floor
//   before:<role>  in front of another piece (a coffee table before a sofa)
//   beside:<role>  next to another piece, against the same wall (a nightstand)
// `minArea` skips a piece in rooms smaller than that many square metres.

export const ROLES = {
	living: [
		{ role: 'sofa', w: 2.0, d: 0.9, h: 0.85, place: 'wall' },
		{ role: 'coffee-table', w: 1.1, d: 0.6, h: 0.42, place: 'before:sofa' },
		{ role: 'armchair', w: 0.85, d: 0.85, h: 0.9, place: 'wall', minArea: 16 },
		{ role: 'dining-table', w: 1.6, d: 0.9, h: 0.76, place: 'center', minArea: 22 },
	],
	bedroom: [
		{ role: 'bed', w: 1.6, d: 2.0, h: 0.9, place: 'headboard' },
		{ role: 'nightstand', w: 0.45, d: 0.4, h: 0.5, place: 'beside:bed' },
		{ role: 'wardrobe', w: 1.2, d: 0.55, h: 2.0, place: 'wall', minArea: 9 },
	],
	kitchen: [
		{ role: 'refrigerator', w: 0.75, d: 0.72, h: 1.8, place: 'wall' },
		{ role: 'stove', w: 0.6, d: 0.62, h: 0.9, place: 'wall' },
	],
	bath: [
		{ role: 'toilet', w: 0.4, d: 0.7, h: 0.78, place: 'wall' },
		{ role: 'sink', w: 0.6, d: 0.45, h: 0.85, place: 'wall' },
		{ role: 'bathtub', w: 1.7, d: 0.75, h: 0.55, place: 'wall', minArea: 4.5 },
	],
	utility: [],
	circulation: [],
	outdoor: [],
	other: [{ role: 'armchair', w: 0.85, d: 0.85, h: 0.9, place: 'wall', minArea: 8 }],
};

const QUERIES = {
	sofa: ['sofa', 'couch'],
	'coffee-table': ['coffee table'],
	armchair: ['armchair'],
	'dining-table': ['dining table'],
	bed: ['bed'],
	nightstand: ['nightstand', 'side table'],
	wardrobe: ['wardrobe', 'cabinet'],
	refrigerator: ['refrigerator', 'fridge'],
	stove: ['stove'],
	toilet: ['toilet'],
	sink: ['bathroom sink', 'washbasin'],
	bathtub: ['bathtub'],
};

/** Catalog items chosen by eye for a modern home, tried before any search. */
export const PREFER = {
	sofa: 'sofa_02',
	'coffee-table': 'modern_coffee_table_01',
	nightstand: 'side_table_01',
	wardrobe: 'modern_wooden_cabinet',
	stove: 'electric_stove',
	'dining-table': 'dining_table',
};

/** Search phrases to try, best first, for a role. */
export const roleQueries = (role) => QUERIES[role] || [role.replace(/-/g, ' ')];

/** Catalog items tagged like these read as period pieces; a modern home skips them. */
export const AVOID_TAGS = ['gothic', 'victorian', 'antique', 'vintage', 'ornate', 'rusty', 'medieval', 'worn', 'aged', 'old', 'chinese'];

/** The Forge prompt for a role the catalog cannot supply (front faces the camera, plain background). */
export const FORGE_PROMPTS = {
	bed: 'a modern double bed with an upholstered grey fabric headboard, white bedding and simple wooden legs, front view',
	nightstand: 'a modern wooden bedside table with one drawer and tapered legs',
	wardrobe: 'a tall modern white two-door wardrobe with slim handles',
	refrigerator: 'a tall stainless steel double-door kitchen refrigerator',
	toilet: 'a white ceramic toilet with a closed lid and a cistern',
	sink: 'a white ceramic bathroom vanity with a rectangular basin and a chrome tap',
	bathtub: 'a white freestanding oval bathtub with a chrome floor-mounted tap',
	sofa: 'a modern three-seat grey fabric sofa with wooden legs',
	armchair: 'a modern upholstered armchair with wooden legs',
};

/** Roles needed for a set of rooms (kind + area), each once. */
export function rolesNeeded(rooms) {
	const out = new Map();
	for (const r of rooms) for (const spec of ROLES[r.kind] || []) if (!spec.minArea || r.areaM2 >= spec.minArea) out.set(spec.role, spec);
	return [...out.values()];
}
