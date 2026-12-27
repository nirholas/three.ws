/* esm.sh - ox@0.9.3/PersonalMessage */
import*as n from"/vendor/cdn/esm.sh/ox@0.9.3/es2022/Hash.mjs";import*as e from"/vendor/cdn/esm.sh/ox@0.9.3/es2022/Hex.mjs";function t(o){let r=e.from(o);return e.concat("0x19",e.fromString(`Ethereum Signed Message:
`+e.size(r)),r)}function a(o){return n.keccak256(t(o))}export{t as encode,a as getSignPayload};
//# sourceMappingURL=PersonalMessage.mjs.map