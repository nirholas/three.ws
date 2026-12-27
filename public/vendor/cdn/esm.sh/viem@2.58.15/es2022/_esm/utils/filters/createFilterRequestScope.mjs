/* esm.sh - viem@2.58.15/_esm/utils/filters/createFilterRequestScope */
function u(e,{method:r}){let t={};return e.transport.type==="fallback"&&e.transport.onResponse?.(({method:s,response:o,status:p,transport:n})=>{p==="success"&&r===s&&(t[o]=n.request)}),(s=>t[s]||e.request)}export{u as createFilterRequestScope};
//# sourceMappingURL=createFilterRequestScope.mjs.map