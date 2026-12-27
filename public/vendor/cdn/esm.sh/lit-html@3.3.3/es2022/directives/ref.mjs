/* esm.sh - lit-html@3.3.3/directives/ref */
import{nothing as o}from"/vendor/cdn/esm.sh/lit-html@3.3.3/es2022/lit-html.mjs";import{AsyncDirective as n}from"/vendor/cdn/esm.sh/lit-html@3.3.3/es2022/async-directive.mjs";import{directive as r}from"/vendor/cdn/esm.sh/lit-html@3.3.3/es2022/directive.mjs";var d=()=>new h,h=class{},e=new WeakMap,v=r(class extends n{render(t){return o}update(t,[s]){let i=s!==this.G;return i&&this.rt(void 0),(i||this.lt!==this.ct)&&(this.G=s,this.ht=t.options?.host,this.rt(this.ct=t.element)),o}rt(t){if(this.G!==void 0)if(this.isConnected||(t=void 0),typeof this.G=="function"){let s=this.ht??globalThis,i=e.get(s);i===void 0&&(i=new WeakMap,e.set(s,i)),i.get(this.G)!==void 0&&this.G.call(this.ht,void 0),i.set(this.G,t),t!==void 0&&this.G.call(this.ht,t)}else this.G.value=t}get lt(){return typeof this.G=="function"?e.get(this.ht??globalThis)?.get(this.G):this.G?.value}disconnected(){this.lt===this.ct&&this.rt(void 0)}reconnected(){this.rt(this.ct)}});export{d as createRef,v as ref};
/*! Bundled license information:

lit-html/directives/ref.js:
  (**
   * @license
   * Copyright 2020 Google LLC
   * SPDX-License-Identifier: BSD-3-Clause
   *)
*/
//# sourceMappingURL=ref.mjs.map