/* esm.sh - viem@2.58.15/_esm/utils/promise/withTimeout */
function c(n,{errorInstance:i=new Error("timed out"),timeout:t,signal:l}){return new Promise((a,r)=>{(async()=>{let o,e=new AbortController;try{t>0&&(o=setTimeout(()=>{l&&e.abort(),r(i)},t)),a(await n({signal:e?.signal||null}))}catch(u){r(u)}finally{clearTimeout(o)}})()})}export{c as withTimeout};
//# sourceMappingURL=withTimeout.mjs.map