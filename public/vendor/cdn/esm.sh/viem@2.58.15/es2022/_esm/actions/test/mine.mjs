/* esm.sh - viem@2.58.15/_esm/actions/test/mine */
import{numberToHex as m}from"/vendor/cdn/esm.sh/viem@2.58.15/es2022/_esm/utils/encoding/toHex.mjs";async function s(e,{blocks:a,interval:o}){e.mode==="ganache"?await e.request({method:"evm_mine",params:[{blocks:m(a)}]}):await e.request({method:`${e.mode}_mine`,params:[m(a),m(o||0)]})}export{s as mine};
//# sourceMappingURL=mine.mjs.map