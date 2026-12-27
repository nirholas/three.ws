/* esm.sh - ox@0.16.9/_esm/core/internal/errors */
var o="0.1.1";function p(e){return e}function c(){return o}function s(e){if(!e)return"";let r=Object.entries(e).map(([t,n])=>n===void 0||n===!1?null:[t,n]).filter(Boolean),i=r.reduce((t,[n])=>Math.max(t,n.length),0);return r.map(([t,n])=>`  ${`${t}:`.padEnd(i+1)}  ${n}`).join(`
`)}export{p as getUrl,c as getVersion,s as prettyPrint};
//# sourceMappingURL=errors.mjs.map