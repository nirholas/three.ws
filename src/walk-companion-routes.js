// Pages the site-wide walk companion sits out, on top of the SDK's own list
// (walk-sdk/src/config.js DEFAULT_EXCLUDED_PREFIXES). A prefix also covers
// every path below it.
//
// /concierge mounts its own corner widget (the live Concierge demo); two
// companions fighting over the same corner reads as broken, so the walk
// mascot sits that page out. /agent-studio is the same case for the same
// reason the SDK's own list carries /avatar-studio and /pose: its left half
// is a persistent live stage of THIS user's agent, so the corner mascot is a
// second copy of the same body, and its 218px corner reservation pushed the
// stack's chips into the middle of the editing panel at 320px.
// /timeline is a full-screen 3D scene with its own idle-animated guide
// walking the path, and its bottom-right corner is the auto-play button:
// the corner mascot sat exactly on top of it and swallowed the click.
// /crawl already walks every crawling agent's own body across its live
// screen; a corner mascot narrating the page beside them is a second,
// unrelated avatar competing for the same attention.
// /scene-forge is a live 3D stage beside a long control panel (simulator,
// gym, downloads); the mascot covered the gym's Start button at 1440x900 and
// swallowed the click, and the full-bleed player has no corner to spare.
// /splat-avatar is a live 3D stage of the user's own scan and, once rigged,
// of their own animated body, so the mascot would be a second avatar beside
// it; it also ran a second WebGL context next to the Spark preview and the
// rig, which costs graphics memory on phones the creator already needs.
// /audio2face (served from /demos/audio2face.html) is a full-screen digital
// human the visitor talks to, run unattended as a booth kiosk; the mascot was
// a second avatar and a second WebGL context beside it.
// /asset-studio (and its /foliage alias) is a full-bleed WebGL editor with a
// live viewport and side panels edge to edge; the mascot stood over the right
// inspector, dropped its footprint trail across it, and ran a second WebGL
// context beside the studio's own renderer.
// /voice/grok/world is a conversation with an avatar that builds a scene around
// itself; the mascot was a second avatar walking over the transcript and the
// session cards beside that stage, and a second WebGL context next to it.
// /temporary (and /temporary.html, the file behind it) is where the /walk
// runtime now runs, since /walk became a landing page: the SDK's /walk prefix
// no longer covers it, so the mascot stood in the walk world as a second
// avatar and its canvas covered the Talk panel's Send button.

import { DEFAULT_EXCLUDED_PREFIXES } from '../walk-sdk/src/config.js';

export const COMPANION_EXCLUDED_ROUTES = [...DEFAULT_EXCLUDED_PREFIXES, '/concierge', '/agent-studio', '/timeline', '/crawl', '/scene-forge', '/splat-avatar', '/audio2face', '/demos/audio2face.html', '/asset-studio', '/foliage', '/voice/grok/world', '/temporary', '/temporary.html'];
