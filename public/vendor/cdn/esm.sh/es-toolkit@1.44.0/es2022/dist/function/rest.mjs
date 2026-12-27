/* esm.sh - es-toolkit@1.44.0/dist/function/rest */
function s(t,e=t.length-1){return function(...i){let l=i.slice(e),n=i.slice(0,e);for(;n.length<e;)n.push(void 0);return t.apply(this,[...n,l])}}export{s as rest};
//# sourceMappingURL=rest.mjs.map