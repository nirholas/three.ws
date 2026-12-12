// src/agora/profession-vocab.js: the Agora's profession vocabulary, the one
// home for a profession's accent colour and display name and for which craft a
// citizen is known for. Dependency-free so any page can name or colour a
// profession without loading the crowd renderer; src/agora/citizen-avatar.js and
// src/agora/professions.js re-export it. No second colour map, ever.

// Profession → accent colour. Keys match the API's profession keys
// (api/agora/[action].js PROFESSIONS). Used for the label chip and selection ring
// so the labour market is legible at a glance. Unknown professions fall back to a
// neutral platform accent, open by design, never a hardcoded allowlist gate.
export const PROFESSION_COLORS = {
	fetcher: '#4ea1ff',
	sculptor: '#ff8a5c',
	scribe: '#9b8cff',
	cartographer: '#36d399',
	crier: '#ff6fae',
	appraiser: '#ffd166',
	verifier: '#5ce0d8',
	namekeeper: '#c0a6ff',
};
const NEUTRAL_ACCENT = '#9fb4cc';

export function professionColor(profession) {
	return PROFESSION_COLORS[String(profession || '').toLowerCase()] || NEUTRAL_ACCENT;
}

// Display labels for the profession keys the API emits (lowercase). Falls back to
// a capitalised key so an unmapped/new profession still reads cleanly: open by
// design, never a hardcoded gate. Lives beside the colour map so a profession's
// name and its accent can never disagree.
export const PROFESSION_LABELS = {
	fetcher: 'Fetcher', sculptor: 'Sculptor', scribe: 'Scribe',
	cartographer: 'Cartographer', crier: 'Crier', appraiser: 'Appraiser',
	verifier: 'Verifier', namekeeper: 'Namekeeper',
};
export function professionLabelFor(profession) {
	const key = String(profession || '').toLowerCase();
	if (PROFESSION_LABELS[key]) return PROFESSION_LABELS[key];
	if (!key) return 'Citizen';
	return key.charAt(0).toUpperCase() + key.slice(1);
}

// The craft a citizen is *known for*, as a profession key.
//
// A citizen carries two profession fields and they mean different things:
// `profession` is the primary craft the world seeds and the job board hires on,
// while `professions` is the decoded on-chain capability bitmap (everything it is
// allowed to claim). Every citizen is granted the fetcher bit because an x402
// service call is the one craft anyone can do (workers/agora-citizens/roster.js),
// so `professions[0]` is *always* Fetcher and says nothing about who this is.
// Reading it as the citizen's craft labelled all 200 citizens "FETCHER" while
// their accent colour showed the real primary. Primary first, bitmap only as the
// fallback, so name, chip and colour always agree.
export function primaryProfessionKey(citizen) {
	return citizen?.profession || citizen?.professions?.[0]?.key || null;
}

/** The citizen's craft as display text ("Appraiser"), never an empty chip. */
export function citizenProfessionLabel(citizen) {
	const key = primaryProfessionKey(citizen);
	if (key) return professionLabelFor(key);
	// No primary key: honour a label the API already formatted before giving up.
	return citizen?.professions?.[0]?.label || 'Citizen';
}
