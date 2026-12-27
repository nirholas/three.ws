/* esm.sh - es-toolkit@1.44.0/dist/array/intersectionBy */
function d(t,p,n){let o=[],c=new Set(p.map(n));for(let e=0;e<t.length;e++){let s=t[e],i=n(s);c.has(i)&&(o.push(s),c.delete(i))}return o}export{d as intersectionBy};
//# sourceMappingURL=intersectionBy.mjs.map