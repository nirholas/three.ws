/* esm.sh - viem@2.58.15/_esm/actions/test/setAutomine */
async function a(e,t){e.mode==="ganache"?t?await e.request({method:"miner_start"}):await e.request({method:"miner_stop"}):await e.request({method:"evm_setAutomine",params:[t]})}export{a as setAutomine};
//# sourceMappingURL=setAutomine.mjs.map