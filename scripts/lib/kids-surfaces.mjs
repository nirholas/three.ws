// Pages built for children. /wonder is a 3D "how things work" explorer for
// ages 6 to 12, and it promises the grown-ups who hand it to a child that
// nothing about the visit leaves the device.
//
// So these pages carry none of the site-wide scripts that talk to a server or
// lead off into the rest of three.ws: the PostHog loader and cookie banner,
// the client error reporter (it beacons to /api/client-errors and Sentry),
// the Atlas palette (Cmd+K search across every product, wallets and trading
// included), the feature tour, and the easter eggs. The injectors in
// vite.config.js and the post-build sweeps (scripts/inject-atlas.mjs,
// scripts/inject-tour-boot.mjs) read this set, and tests/wonder.test.js holds
// the built page to it.

import { basename } from 'node:path';

export const KIDS_ENTRIES = new Set(['wonder.html']);

export function isKidsEntry(filename) {
	return KIDS_ENTRIES.has(basename(String(filename || '')));
}
