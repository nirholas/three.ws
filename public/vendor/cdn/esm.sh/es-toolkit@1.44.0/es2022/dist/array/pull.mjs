/* esm.sh - es-toolkit@1.44.0/dist/array/pull */
function i(e,l){let u=new Set(l),n=0;for(let t=0;t<e.length;t++)if(!u.has(e[t])){if(!Object.hasOwn(e,t)){delete e[n++];continue}e[n++]=e[t]}return e.length=n,e}export{i as pull};
//# sourceMappingURL=pull.mjs.map