/* esm.sh - viem@2.58.15/_esm/utils/stringify */
var u=(s,t,e)=>{let i=Array.isArray(t)?new Set(t.map(String)):void 0,r=!0;return JSON.stringify(s,function(f,n){if(i){if(r)r=!1;else if(!Array.isArray(this)&&!i.has(f))return}let o=typeof n=="bigint"?n.toString():n;return typeof t=="function"?t.call(this,f,o):o},e)};export{u as stringify};
//# sourceMappingURL=stringify.mjs.map