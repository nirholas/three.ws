/* esm.sh - es-toolkit@1.44.0/dist/string/trimStart */
function i(t,n){if(n===void 0)return t.trimStart();let e=0;switch(typeof n){case"string":{for(;e<t.length&&t[e]===n;)e++;break}case"object":for(;e<t.length&&n.includes(t[e]);)e++}return t.substring(e)}export{i as trimStart};
//# sourceMappingURL=trimStart.mjs.map