/* esm.sh - @noble/curves@1.9.1/_shortw_utils */
import{hmac as c}from"/vendor/cdn/esm.sh/@noble/hashes@1.8.0/es2022/hmac.mjs";import{concatBytes as m,randomBytes as n}from"/vendor/cdn/esm.sh/@noble/hashes@1.8.0/es2022/utils.mjs";import{weierstrass as a}from"/vendor/cdn/esm.sh/@noble/curves@1.9.1/es2022/abstract/weierstrass.mjs";function i(r){return{hash:r,hmac:(e,...t)=>c(r,e,m(...t)),randomBytes:n}}function u(r,e){let t=o=>a({...r,...i(o)});return{...t(e),create:t}}export{u as createCurve,i as getHash};
/*! Bundled license information:

@noble/curves/esm/_shortw_utils.js:
  (*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) *)
*/
//# sourceMappingURL=_shortw_utils.mjs.map