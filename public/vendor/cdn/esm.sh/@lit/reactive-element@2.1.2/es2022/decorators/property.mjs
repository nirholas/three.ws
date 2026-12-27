/* esm.sh - @lit/reactive-element@2.1.2/decorators/property */
import{notEqual as p,defaultConverter as d}from"/vendor/cdn/esm.sh/@lit/reactive-element@2.1.2/es2022/reactive-element.mjs";var l={attribute:!0,type:String,converter:d,reflect:!1,hasChanged:p},u=(t=l,n,r)=>{let{kind:s,metadata:i}=r,o=globalThis.litPropertyMetadata.get(i);if(o===void 0&&globalThis.litPropertyMetadata.set(i,o=new Map),s==="setter"&&((t=Object.create(t)).wrapped=!0),o.set(r.name,t),s==="accessor"){let{name:a}=r;return{set(e){let c=n.get.call(this);n.set.call(this,e),this.requestUpdate(a,c,t,!0,e)},init(e){return e!==void 0&&this.C(a,void 0,t,e),e}}}if(s==="setter"){let{name:a}=r;return function(e){let c=this[a];n.call(this,e),this.requestUpdate(a,c,t,!0,e)}}throw Error("Unsupported decorator location: "+s)};function y(t){return(n,r)=>typeof r=="object"?u(t,n,r):((s,i,o)=>{let a=i.hasOwnProperty(o);return i.constructor.createProperty(o,s),a?Object.getOwnPropertyDescriptor(i,o):void 0})(t,n,r)}export{y as property,u as standardProperty};
/*! Bundled license information:

@lit/reactive-element/decorators/property.js:
  (**
   * @license
   * Copyright 2017 Google LLC
   * SPDX-License-Identifier: BSD-3-Clause
   *)
*/
//# sourceMappingURL=property.mjs.map