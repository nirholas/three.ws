/* esm.sh - es-toolkit@1.44.0/dist/array/maxBy */
function u(n,t){if(n.length===0)return;let l=n[0],r=t(l,0,n);for(let e=1;e<n.length;e++){let f=n[e],o=t(f,e,n);o>r&&(r=o,l=f)}return l}export{u as maxBy};
//# sourceMappingURL=maxBy.mjs.map