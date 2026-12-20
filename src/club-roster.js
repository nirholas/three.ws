// /club roster: who dances on each pole and which bundled rigs the two avatar
// pickers offer (the alley agent switcher in src/club-entrance.js and the
// per-pole picker in src/club.js).
//
// Every rig listed here must be one the club's clip library can drive: idle
// has to retarget onto it and leave it standing. A rig that fails is not a
// cosmetic problem. The stage silently swaps in the default rig, so a pole
// card names one dancer while another one stands on the disc, and the visitor
// still pays to download the rig that was thrown away.
// tests/club-roster.test.js loads each listed GLB and plays idle on it.

export const DEFAULT_AVATAR_URL = '/avatars/default.glb';

// One entry per pole, in pole order. `avatar` is a bundled GLB path.
export const DANCER_META = [
	{ name: 'Dylan', bio: 'Neon pink heat. Fast, precise, relentless.', palette: 'pink', avatar: '/avatars/realistic-female.glb' },
	{ name: 'Nich', bio: 'Cyan cool. Fluid, hypnotic, in control.', palette: 'cyan', avatar: '/avatars/michelle.glb' },
	{ name: 'Boss Vernington', bio: 'Amber muscle. Pure power on the pole.', palette: 'amber', avatar: '/avatars/studio.glb' },
];

// The alley agent switcher's offline catalog. Gallery avatars are appended at
// runtime and verified at swap time.
export const ENTRANCE_AGENTS = [
	{ key: 'default', name: 'Aria', url: DEFAULT_AVATAR_URL },
	{ key: 'michelle', name: 'Michelle', url: '/avatars/michelle.glb' },
	{ key: 'realistic-female', name: 'Realistic', url: '/avatars/realistic-female.glb' },
	{ key: 'studio', name: 'Studio', url: '/avatars/studio.glb' },
];

// The per-pole picker's bundled tiles. Gallery avatars are appended at runtime.
export const STAGE_BUNDLED_AVATARS = [
	{ key: 'bundled-michelle', name: 'Michelle', url: '/avatars/michelle.glb' },
	{ key: 'bundled-studio', name: 'Studio', url: '/avatars/studio.glb' },
	{ key: 'bundled-realistic', name: 'Realistic', url: '/avatars/realistic-female.glb' },
	{ key: 'bundled-classic', name: 'Classic', url: DEFAULT_AVATAR_URL },
];
