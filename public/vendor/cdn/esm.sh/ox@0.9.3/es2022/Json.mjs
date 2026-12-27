/* esm.sh - ox@0.9.3/Json */
var o="#__bigint";function e(i,n){return JSON.parse(i,(r,f)=>{let t=f;return typeof t=="string"&&t.endsWith(o)?BigInt(t.slice(0,-o.length)):typeof n=="function"?n(r,t):t})}function u(i,n,r){return JSON.stringify(i,(f,t)=>typeof n=="function"?n(f,t):typeof t=="bigint"?t.toString()+o:t,r)}export{e as parse,u as stringify};
//# sourceMappingURL=Json.mjs.map