/**
 * The list of render-realism features. One line per feature module.
 *
 * A feature module exports a descriptor (see registry.js). When one lands,
 * add its import and a registerRealismFeature call here; the viewer and the
 * cinematic pipeline only talk to this file.
 */

import { registerRealismFeature, applyRealismFeatures, listRealismFeatures } from './registry.js';
import { skinTranslucencyFeature } from './skin-sss.js';
import { eyeShadingFeature } from './eye-shading.js';

registerRealismFeature(skinTranslucencyFeature);
registerRealismFeature(eyeShadingFeature);

export { applyRealismFeatures, listRealismFeatures, registerRealismFeature };
