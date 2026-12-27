/* esm.sh - es-toolkit@1.44.0/dist/array/remove */
function c(e,i){let l=e.slice(),o=[],t=0;for(let n=0;n<e.length;n++){if(i(e[n],n,l)){o.push(e[n]);continue}if(!Object.hasOwn(e,n)){delete e[t++];continue}e[t++]=e[n]}return e.length=t,o}export{c as remove};
//# sourceMappingURL=remove.mjs.map