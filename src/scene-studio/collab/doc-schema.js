// The shared Yjs document for a Scene Studio room. This file is the single
// definition of its layout; docs/scene-studio-co-editing.md describes the same
// thing in prose. Every other collab module reads and writes through the
// accessors here, so order 208 (team asset store) and anything else that joins
// a room builds on one schema.
//
//   meta        Y.Map    schema (number), seeded (bool), title
//   objects     Y.Map    uuid -> Y.Map (see ObjectKey)
//   geometries  Y.Map    uuid -> JSON string of BufferGeometry.toJSON()
//   materials   Y.Map    uuid -> JSON string of Material.toJSON() (textures and images inline)
//   scene       Y.Map    background (JSON string), fog (JSON string)
//   comments    Y.Map    id -> Y.Map (see CommentKey)
//   versions    Y.Array  Y.Map {id, label, at, by, kind, snapshot, screenshot}
//   agents      Y.Map    name -> Y.Map {name, color, activeUntil, action}
//   activity    Y.Array  {by, kind, label, at}, capped at ACTIVITY_CAP

export const SCHEMA_VERSION = 1;
export const ACTIVITY_CAP = 100;
export const VERSIONS_CAP = 20;
export const ROOT = 'root';

/** Keys of one entry in `objects`. */
export const ObjectKey = Object.freeze({
	/** 'node' (one object, children are their own entries) or 'tree' (a whole top-level subtree). */
	kind: 'kind',
	/** Parent uuid, or ROOT for a child of the scene. */
	parent: 'parent',
	/** Index among siblings. Ties break on uuid. */
	order: 'order',
	/** node: Object3D JSON without transform or children. tree: full toJSON() wrapper string. */
	data: 'data',
	pos: 'pos',
	rot: 'rot',
	scl: 'scl',
	/** Display name of the last editor, for attribution. */
	by: 'by',
});

/** Keys of one entry in `comments`. `replies` is a Y.Array of Y.Map {id, author, body, at, mentions}. */
export const CommentKey = Object.freeze({
	id: 'id',
	object: 'object',
	/** Pin point in the object's local space, [x, y, z], so the pin follows the object. */
	local: 'local',
	author: 'author',
	color: 'color',
	body: 'body',
	at: 'at',
	mentions: 'mentions',
	resolved: 'resolved',
	replies: 'replies',
});

const NAMES = [
	'Heron', 'Otter', 'Lynx', 'Falcon', 'Marten', 'Ibis', 'Tern', 'Kestrel', 'Pika', 'Wren', 'Egret', 'Gecko',
];

export const PALETTE = ['#ff6b6b', '#ffa94d', '#ffd43b', '#69db7c', '#38d9a9', '#4dabf7', '#9775fa', '#f783ac'];

/** Stable color for a client or a name. */
export function colorFor(seed) {
	let h = 0;
	for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return PALETTE[h % PALETTE.length];
}

/** A friendly default name for someone who is not signed in. */
export function guestName() {
	return `${NAMES[Math.floor(Math.random() * NAMES.length)]} ${Math.floor(10 + Math.random() * 90)}`;
}

/** Names mentioned with @ in a comment, matched against the people in the room. */
export function parseMentions(body, names) {
	const lower = String(body).toLowerCase();
	const hits = [];
	for (const name of names) {
		if (!name) continue;
		if (lower.includes(`@${String(name).toLowerCase()}`)) hits.push(name);
	}
	return hits;
}

export function docMaps(doc) {
	return {
		meta: doc.getMap('meta'),
		objects: doc.getMap('objects'),
		geometries: doc.getMap('geometries'),
		materials: doc.getMap('materials'),
		scene: doc.getMap('scene'),
		comments: doc.getMap('comments'),
		versions: doc.getArray('versions'),
		agents: doc.getMap('agents'),
		activity: doc.getArray('activity'),
	};
}
