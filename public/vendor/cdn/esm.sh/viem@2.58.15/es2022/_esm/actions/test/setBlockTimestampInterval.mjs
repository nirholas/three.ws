/* esm.sh - viem@2.58.15/_esm/actions/test/setBlockTimestampInterval */
async function r(t,{interval:e}){let a=t.mode==="hardhat"?e*1e3:e;await t.request({method:`${t.mode}_setBlockTimestampInterval`,params:[a]})}export{r as setBlockTimestampInterval};
//# sourceMappingURL=setBlockTimestampInterval.mjs.map