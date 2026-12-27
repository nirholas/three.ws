/* esm.sh - viem@2.58.15/_esm/actions/test/setCode */
async function t(e,{address:a,bytecode:o}){e.mode==="ganache"?await e.request({method:"evm_setAccountCode",params:[a,o]}):await e.request({method:`${e.mode}_setCode`,params:[a,o]})}export{t as setCode};
//# sourceMappingURL=setCode.mjs.map