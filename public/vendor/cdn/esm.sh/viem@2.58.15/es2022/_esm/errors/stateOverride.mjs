/* esm.sh - viem@2.58.15/_esm/errors/stateOverride */
import{BaseError as f}from"/vendor/cdn/esm.sh/viem@2.58.15/es2022/_esm/errors/base.mjs";var o=class extends f{constructor({address:r}){super(`State for account "${r}" is set multiple times.`,{name:"AccountStateConflictError"})}},a=class extends f{constructor(){super("state and stateDiff are set on the same account.",{name:"StateAssignmentConflictError"})}};function i(t){return t.reduce((r,{slot:c,value:e})=>`${r}        ${c}: ${e}
`,"")}function u(t){return t.reduce((r,{address:c,...e})=>{let n=`${r}    ${c}:
`;return e.nonce&&(n+=`      nonce: ${e.nonce}
`),e.balance&&(n+=`      balance: ${e.balance}
`),e.code&&(n+=`      code: ${e.code}
`),e.state&&(n+=`      state:
`,n+=i(e.state)),e.stateDiff&&(n+=`      stateDiff:
`,n+=i(e.stateDiff)),n},`  State Override:
`).slice(0,-1)}export{o as AccountStateConflictError,a as StateAssignmentConflictError,i as prettyStateMapping,u as prettyStateOverride};
//# sourceMappingURL=stateOverride.mjs.map