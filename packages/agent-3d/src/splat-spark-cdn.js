// Spark for the single-file <agent-3d> embed.
//
// @sparkjsdev/spark ships its wasm as 2.4MB of base64 inside its own JS, so
// bundling it put that into every embed's first download. The embed loads
// the same pinned version from a CDN at first use instead, bound to the
// embed's own three so its objects render with the embed's renderer.
// splat-stage.js imports this only in that build; every other build bundles
// the installed copy. Keep the pin equal to the lockfile's version.

import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { importWithBindings } from './shared/shared-three-module.js';

export const SPARK_VERSION = '2.4.0';
const FILE = `@sparkjsdev/spark@${SPARK_VERSION}/dist/spark.module.js`;
export const SPARK_CDN_URLS = [`https://cdn.jsdelivr.net/npm/${FILE}`, `https://unpkg.com/${FILE}`];

export function loadSparkFromCdn() {
	return importWithBindings(SPARK_CDN_URLS, {
		three: THREE,
		'three/addons/postprocessing/Pass.js': { FullScreenQuad },
	});
}
