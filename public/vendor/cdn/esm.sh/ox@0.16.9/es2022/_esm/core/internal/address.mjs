/* esm.sh - ox@0.16.9/_esm/core/internal/address */
function e(n){if(typeof n!="string"||n.length!==42||n.charCodeAt(0)!==48||n.charCodeAt(1)!==120)return 0;let c=!1;for(let o=2;o<42;o++){let t=n.charCodeAt(o);if(!(t>=48&&t<=57)&&!(t>=97&&t<=102)){if(t>=65&&t<=70){c=!0;continue}return 0}}return c?2:1}export{e as classify};
//# sourceMappingURL=address.mjs.map