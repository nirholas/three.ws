/* esm.sh - viem@2.58.15/_esm/utils/data/isHex */
function f(t,{even:r=!1,strict:e=!0}={}){return!t||typeof t!="string"||r&&t.length%2!==0?!1:e?/^0x[0-9a-fA-F]*$/.test(t):t.startsWith("0x")}export{f as isHex};
//# sourceMappingURL=isHex.mjs.map