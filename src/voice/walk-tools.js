// Grok Voice function tools for walking an avatar through /walk.
//
// Three realtime function tools (the shape docs.x.ai's speech-to-speech guide
// documents under "Custom function tools"), run in the visitor's browser by
// GrokRealtime's onToolCall:
//
//   walk_to({ place?, x?, z? })  start walking; answers at once with
//                                { status: 'walking', place, eta_s } so Grok
//                                keeps talking while the avatar walks
//   list_places()                the landmarks and NPCs of the current world
//   stop_walking()               stop where the avatar stands
//
// Nothing here claims an arrival: walk_to only says the walk started. When
// the walk really ends, onWalkSettled reports the outcome and the page tells
// Grok with a note from the page (GrokRealtime#reportEvent), so "we're there"
// is only ever said after the avatar is there.

export const WALK_TOOL_SCHEMAS = Object.freeze([
	{
		type: 'function',
		name: 'walk_to',
		description:
			"Walk the person's avatar to a named place (a landmark or person from list_places) or to a point given as x and z in metres. The avatar plans a path around obstacles. Returns at once with status 'walking' and an eta in seconds; you will get a note from the page when the walk really ends. Never say the avatar arrived before that note.",
		parameters: {
			type: 'object',
			properties: {
				place: { type: 'string', description: 'The name of a place from list_places, for example "the old shade tree".' },
				x: { type: 'number', description: 'Target x in metres, when no place is named.' },
				z: { type: 'number', description: 'Target z in metres, when no place is named.' },
			},
		},
	},
	{
		type: 'function',
		name: 'list_places',
		description: 'List the named places in the current world (landmarks and the people walking around) with how far each is from the avatar. Call this before walk_to when you are not sure of a name.',
		parameters: { type: 'object', properties: {} },
	},
	{
		type: 'function',
		name: 'stop_walking',
		description: 'Stop the avatar where it stands.',
		parameters: { type: 'object', properties: {} },
	},
]);

export const WALK_VOICE_INSTRUCTIONS = [
	'You are walking with the person through a small 3D world on three.ws. You can move their avatar with your tools.',
	'When they ask to go somewhere, call walk_to with the place name (call list_places first if you do not know the names). Say you are heading there, in a few words.',
	'walk_to only starts the walk. Wait for the note from the page that says the walk finished before you say you arrived. If the note says it could not get there, say so plainly.',
	'Never make up a place: use only names list_places returns, or x and z the person gives you. Keep replies short and spoken.',
].join(' ');

const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Bind the tools to a page. Dependencies:
 *   startWalk({ x, z, place }) -> { place, target, path_m, eta_s, done }
 *                                 (throws err.code 'unreachable', err.reason)
 *   stopWalking() -> boolean
 *   listPlaces() -> [{ name, x, z, kind }]
 *   position() -> { x, z }
 *   worldName() -> string
 *   onWalkSettled({ ok, place, target, distance_m, code, reason }) when a walk ends
 */
export function createWalkTools({ startWalk, stopWalking, listPlaces, position, worldName, onWalkSettled = () => {} }) {
	function placesWithDistance() {
		const p = position();
		return listPlaces()
			.map((pl) => ({ name: pl.name, kind: pl.kind, distance_m: round(Math.hypot(pl.x - p.x, pl.z - p.z)) }))
			.sort((a, b) => a.distance_m - b.distance_m);
	}

	async function walk(args) {
		const place = typeof args.place === 'string' ? args.place.trim().slice(0, 80) : '';
		const x = Number(args.x);
		const z = Number(args.z);
		const hasPoint = Number.isFinite(x) && Number.isFinite(z);
		if (!place && !hasPoint) return { error: 'Give a place name from list_places, or x and z in metres.' };
		let plan;
		try {
			plan = await startWalk(place ? { place } : { x, z });
		} catch (err) {
			if (err?.code === 'unreachable') {
				if (err.reason === 'unknown_place') {
					return { status: 'unknown_place', message: `There is no place called "${place}" here.`, places: placesWithDistance().map((p) => p.name) };
				}
				return { status: 'unreachable', message: 'There is no way to walk there from here.' };
			}
			return { error: err?.message || 'The walk could not start.' };
		}
		const label = plan.place || null;
		plan.done.then(
			(res) => onWalkSettled({ ok: true, place: label, target: plan.target, distance_m: res.distance_m }),
			(err) => {
				// A newer walk_to replaced this one: the newer walk reports itself.
				if (err?.reason === 'replaced') return;
				onWalkSettled({ ok: false, place: label, target: plan.target, code: err?.code || 'cancelled', reason: err?.reason || null });
			},
		);
		return {
			status: 'walking',
			place: label,
			target: { x: round(plan.target.x, 2), z: round(plan.target.z, 2) },
			distance_m: plan.path_m,
			eta_s: plan.eta_s,
		};
	}

	return {
		schemas: WALK_TOOL_SCHEMAS,
		async run(name, args = {}) {
			switch (name) {
				case 'walk_to':
					return walk(args);
				case 'list_places':
					return { world: worldName(), places: placesWithDistance() };
				case 'stop_walking':
					return { stopped: stopWalking() };
				default:
					return { error: `Unknown tool ${name}.` };
			}
		},
	};
}

/** The note the page sends Grok when a walk ends (see onWalkSettled). */
export function walkSettledNote(e) {
	const where = e.place ? e.place : e.target ? `the point (${round(e.target.x)}, ${round(e.target.z)})` : 'the destination';
	if (e.ok) return `The walk to ${where} finished: the avatar arrived after ${round(e.distance_m)} metres. Tell the person in one short sentence.`;
	if (e.code === 'stuck') return `The walk to ${where} stopped: something is in the way. Tell the person in one short sentence.`;
	if (e.reason === 'stopped') return `The walk to ${where} was stopped as asked.`;
	return `The walk to ${where} was cancelled before arriving (the person moved the avatar themselves). Do not say it arrived.`;
}
