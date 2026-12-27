/* esm.sh - @noble/curves@1.2.0/_shortw_utils */
import{hmac as c}from"/vendor/cdn/esm.sh/@noble/hashes@1.3.2/es2022/hmac.mjs";import{concatBytes as m,randomBytes as n}from"/vendor/cdn/esm.sh/@noble/hashes@1.3.2/es2022/utils.mjs";import{weierstrass as a}from"/vendor/cdn/esm.sh/@noble/curves@1.2.0/es2022/abstract/weierstrass.mjs";function f(r){return{hash:r,hmac:(t,...e)=>c(r,t,m(...e)),randomBytes:n}}function u(r,t){let e=o=>a({...r,...f(o)});return Object.freeze({...e(t),create:e})}export{u as createCurve,f as getHash};
/*! Bundled license information:

@noble/curves/esm/_shortw_utils.js:
  (*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) *)
*/
//# sourceMappingURL=_shortw_utils.mjs.map