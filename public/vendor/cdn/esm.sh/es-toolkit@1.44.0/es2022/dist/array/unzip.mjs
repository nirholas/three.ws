/* esm.sh - es-toolkit@1.44.0/dist/array/unzip */
function o(n){let r=0;for(let t=0;t<n.length;t++)n[t].length>r&&(r=n[t].length);let l=new Array(r);for(let t=0;t<r;t++){l[t]=new Array(n.length);for(let e=0;e<n.length;e++)l[t][e]=n[e][t]}return l}export{o as unzip};
//# sourceMappingURL=unzip.mjs.map