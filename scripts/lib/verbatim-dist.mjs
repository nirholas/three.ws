// HTML under dist/ that every post-build sweep must leave byte for byte.
//
//   ibm/    publish-once partner artifacts uploaded to a host we do not control
//           (see VERBATIM_DIST_DIRS in vite.config.js for the full story).
//   three/  vendored third-party files copied by scripts/copy-three-decoders.mjs:
//           the three.js decoders and Google's three-live bundles, including
//           three-live-sandbox.html, the page <three-live> loads into an
//           opaque-origin iframe under its own CSP. Site tags written into it
//           (tour boot, Atlas, inline behaviors, mobile.css, easter eggs, the
//           iOS bridge, the __THREE__ guard) are all blocked there and log a CSP
//           violation for every scene.
//
// The vite.config.js sweeps and scripts/inject-*.mjs all walk dist/ through
// listDistHtml, so a new verbatim tree is one entry here.

import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const VERBATIM_DIST_DIRS = new Set(['ibm', 'three']);

/** Every .html file under distDir a sweep may rewrite: the verbatim trees are skipped. */
export function listDistHtml(distDir) {
	const out = [];
	const walk = (dir, top) => {
		for (const name of readdirSync(dir)) {
			const p = join(dir, name);
			let st;
			try {
				st = statSync(p);
			} catch {
				continue;
			}
			if (st.isDirectory()) {
				if (top && VERBATIM_DIST_DIRS.has(name)) continue;
				walk(p, false);
			} else if (name.endsWith('.html')) out.push(p);
		}
	};
	walk(distDir, true);
	return out;
}
