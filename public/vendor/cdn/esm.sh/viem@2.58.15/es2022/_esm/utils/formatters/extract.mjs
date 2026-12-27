/* esm.sh - viem@2.58.15/_esm/utils/formatters/extract */
function y(t,{format:r}){if(!r)return{};let e={};function i(c){let s=Object.keys(c);for(let n of s)n in t&&(e[n]=t[n]),c[n]&&typeof c[n]=="object"&&!Array.isArray(c[n])&&i(c[n])}let o=r(t||{});return i(o),e}export{y as extract};
//# sourceMappingURL=extract.mjs.map