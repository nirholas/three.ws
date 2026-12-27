/* esm.sh - es-toolkit@1.44.0/dist/array/shuffle */
function r(n){let t=n.slice();for(let o=t.length-1;o>=1;o--){let e=Math.floor(Math.random()*(o+1));[t[o],t[e]]=[t[e],t[o]]}return t}export{r as shuffle};
//# sourceMappingURL=shuffle.mjs.map