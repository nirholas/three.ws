// Shared animation runtime. The retargeting engine comes from @three-ws/retarget
// and is bundled into dist/ by build.mjs, so npm consumers only need three.

export { AnimationManager } from '@three-ws/retarget';
export { LookAtController } from './look-at.js';
