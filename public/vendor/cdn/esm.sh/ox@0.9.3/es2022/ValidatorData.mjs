/* esm.sh - ox@0.9.3/ValidatorData */
import*as a from"/vendor/cdn/esm.sh/ox@0.9.3/es2022/Hash.mjs";import*as o from"/vendor/cdn/esm.sh/ox@0.9.3/es2022/Hex.mjs";function n(t){let{data:r,validator:e}=t;return o.concat("0x19","0x00",e,o.from(r))}function c(t){return a.keccak256(n(t))}export{n as encode,c as getSignPayload};
//# sourceMappingURL=ValidatorData.mjs.map