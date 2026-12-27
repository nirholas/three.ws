/* esm.sh - viem@2.58.15/_esm/actions/test/setIntervalMining */
async function r(t,{interval:e}){let n=t.mode==="hardhat"?e*1e3:e;await t.request({method:"evm_setIntervalMining",params:[n]})}export{r as setIntervalMining};
//# sourceMappingURL=setIntervalMining.mjs.map