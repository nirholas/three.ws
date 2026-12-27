/* esm.sh - es-toolkit@1.44.0/dist/array/chunk */
function u(e,t){if(!Number.isInteger(t)||t<=0)throw new Error("Size must be an integer greater than zero.");let r=Math.ceil(e.length/t),o=Array(r);for(let n=0;n<r;n++){let c=n*t,h=c+t;o[n]=e.slice(c,h)}return o}export{u as chunk};
//# sourceMappingURL=chunk.mjs.map