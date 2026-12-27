/* esm.sh - viem@2.58.15/_esm/actions/test/getAutomine */
async function t(e){return e.mode==="ganache"?await e.request({method:"eth_mining"}):await e.request({method:`${e.mode}_getAutomine`})}export{t as getAutomine};
//# sourceMappingURL=getAutomine.mjs.map