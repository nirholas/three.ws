/* esm.sh - @lit/reactive-element@1.6.3/decorators/query-assigned-nodes */
import{decorateProperty as d}from"/vendor/cdn/esm.sh/@lit/reactive-element@1.6.3/es2022/decorators/base.mjs";import{queryAssignedElements as u}from"/vendor/cdn/esm.sh/@lit/reactive-element@1.6.3/es2022/decorators/query-assigned-elements.mjs";function p(e,s,l){let o,t=e;return typeof e=="object"?(t=e.slot,o=e):o={flatten:s},l?u({slot:t,flatten:s,selector:l}):d({descriptor:c=>({get(){var r,n;let a="slot"+(t?`[name=${t}]`:":not([name])"),i=(r=this.renderRoot)===null||r===void 0?void 0:r.querySelector(a);return(n=i?.assignedNodes(o))!==null&&n!==void 0?n:[]},enumerable:!0,configurable:!0})})}export{p as queryAssignedNodes};
/*! Bundled license information:

@lit/reactive-element/decorators/query-assigned-nodes.js:
  (**
   * @license
   * Copyright 2017 Google LLC
   * SPDX-License-Identifier: BSD-3-Clause
   *)
*/
//# sourceMappingURL=query-assigned-nodes.mjs.map