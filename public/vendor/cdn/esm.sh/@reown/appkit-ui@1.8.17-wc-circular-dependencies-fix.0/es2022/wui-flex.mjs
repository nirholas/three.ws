/* esm.sh - @reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/wui-flex */
import{LitElement as B,html as I}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as m}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{css as w,unsafeCSS as X}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{css as U,unsafeCSS as G}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";var A={black:"#202020",white:"#FFFFFF",white010:"rgba(255, 255, 255, 0.1)",accent010:"rgba(9, 136, 240, 0.1)",accent020:"rgba(9, 136, 240, 0.2)",accent030:"rgba(9, 136, 240, 0.3)",accent040:"rgba(9, 136, 240, 0.4)",accent050:"rgba(9, 136, 240, 0.5)",accent060:"rgba(9, 136, 240, 0.6)",accent070:"rgba(9, 136, 240, 0.7)",accent080:"rgba(9, 136, 240, 0.8)",accent090:"rgba(9, 136, 240, 0.9)",accent100:"rgba(9, 136, 240, 1.0)",accentSecondary010:"rgba(199, 185, 148, 0.1)",accentSecondary020:"rgba(199, 185, 148, 0.2)",accentSecondary030:"rgba(199, 185, 148, 0.3)",accentSecondary040:"rgba(199, 185, 148, 0.4)",accentSecondary050:"rgba(199, 185, 148, 0.5)",accentSecondary060:"rgba(199, 185, 148, 0.6)",accentSecondary070:"rgba(199, 185, 148, 0.7)",accentSecondary080:"rgba(199, 185, 148, 0.8)",accentSecondary090:"rgba(199, 185, 148, 0.9)",accentSecondary100:"rgba(199, 185, 148, 1.0)",productWalletKit:"#FFB800",productAppKit:"#FF573B",productCloud:"#0988F0",productDocumentation:"#008847",neutrals050:"#F6F6F6",neutrals100:"#F3F3F3",neutrals200:"#E9E9E9",neutrals300:"#D0D0D0",neutrals400:"#BBB",neutrals500:"#9A9A9A",neutrals600:"#6C6C6C",neutrals700:"#4F4F4F",neutrals800:"#363636",neutrals900:"#2A2A2A",neutrals1000:"#252525",semanticSuccess010:"rgba(48, 164, 107, 0.1)",semanticSuccess020:"rgba(48, 164, 107, 0.2)",semanticSuccess030:"rgba(48, 164, 107, 0.3)",semanticSuccess040:"rgba(48, 164, 107, 0.4)",semanticSuccess050:"rgba(48, 164, 107, 0.5)",semanticSuccess060:"rgba(48, 164, 107, 0.6)",semanticSuccess070:"rgba(48, 164, 107, 0.7)",semanticSuccess080:"rgba(48, 164, 107, 0.8)",semanticSuccess090:"rgba(48, 164, 107, 0.9)",semanticSuccess100:"rgba(48, 164, 107, 1.0)",semanticError010:"rgba(223, 74, 52, 0.1)",semanticError020:"rgba(223, 74, 52, 0.2)",semanticError030:"rgba(223, 74, 52, 0.3)",semanticError040:"rgba(223, 74, 52, 0.4)",semanticError050:"rgba(223, 74, 52, 0.5)",semanticError060:"rgba(223, 74, 52, 0.6)",semanticError070:"rgba(223, 74, 52, 0.7)",semanticError080:"rgba(223, 74, 52, 0.8)",semanticError090:"rgba(223, 74, 52, 0.9)",semanticError100:"rgba(223, 74, 52, 1.0)",semanticWarning010:"rgba(243, 161, 63, 0.1)",semanticWarning020:"rgba(243, 161, 63, 0.2)",semanticWarning030:"rgba(243, 161, 63, 0.3)",semanticWarning040:"rgba(243, 161, 63, 0.4)",semanticWarning050:"rgba(243, 161, 63, 0.5)",semanticWarning060:"rgba(243, 161, 63, 0.6)",semanticWarning070:"rgba(243, 161, 63, 0.7)",semanticWarning080:"rgba(243, 161, 63, 0.8)",semanticWarning090:"rgba(243, 161, 63, 0.9)",semanticWarning100:"rgba(243, 161, 63, 1.0)"},x={core:{backgroundAccentPrimary:"#0988F0",backgroundAccentCertified:"#C7B994",backgroundWalletKit:"#FFB800",backgroundAppKit:"#FF573B",backgroundCloud:"#0988F0",backgroundDocumentation:"#008847",backgroundSuccess:"rgba(48, 164, 107, 0.20)",backgroundError:"rgba(223, 74, 52, 0.20)",backgroundWarning:"rgba(243, 161, 63, 0.20)",textAccentPrimary:"#0988F0",textAccentCertified:"#C7B994",textWalletKit:"#FFB800",textAppKit:"#FF573B",textCloud:"#0988F0",textDocumentation:"#008847",textSuccess:"#30A46B",textError:"#DF4A34",textWarning:"#F3A13F",borderAccentPrimary:"#0988F0",borderSecondary:"#C7B994",borderSuccess:"#30A46B",borderError:"#DF4A34",borderWarning:"#F3A13F",foregroundAccent010:"rgba(9, 136, 240, 0.1)",foregroundAccent020:"rgba(9, 136, 240, 0.2)",foregroundAccent040:"rgba(9, 136, 240, 0.4)",foregroundAccent060:"rgba(9, 136, 240, 0.6)",foregroundSecondary020:"rgba(199, 185, 148, 0.2)",foregroundSecondary040:"rgba(199, 185, 148, 0.4)",foregroundSecondary060:"rgba(199, 185, 148, 0.6)",iconAccentPrimary:"#0988F0",iconAccentCertified:"#C7B994",iconSuccess:"#30A46B",iconError:"#DF4A34",iconWarning:"#F3A13F",glass010:"rgba(255, 255, 255, 0.1)",zIndex:"9999"},dark:{overlay:"rgba(0, 0, 0, 0.50)",backgroundPrimary:"#202020",backgroundInvert:"#FFFFFF",textPrimary:"#FFFFFF",textSecondary:"#9A9A9A",textTertiary:"#BBBBBB",textInvert:"#202020",borderPrimary:"#2A2A2A",borderPrimaryDark:"#363636",borderSecondary:"#4F4F4F",foregroundPrimary:"#252525",foregroundSecondary:"#2A2A2A",foregroundTertiary:"#363636",iconDefault:"#9A9A9A",iconInverse:"#FFFFFF"},light:{overlay:"rgba(230 , 230, 230, 0.5)",backgroundPrimary:"#FFFFFF",borderPrimaryDark:"#E9E9E9",backgroundInvert:"#202020",textPrimary:"#202020",textSecondary:"#9A9A9A",textTertiary:"#6C6C6C",textInvert:"#FFFFFF",borderPrimary:"#E9E9E9",borderSecondary:"#D0D0D0",foregroundPrimary:"#F3F3F3",foregroundSecondary:"#E9E9E9",foregroundTertiary:"#D0D0D0",iconDefault:"#9A9A9A",iconInverse:"#202020"}},T={1:"4px",2:"8px",10:"10px",3:"12px",4:"16px",6:"24px",5:"20px",8:"32px",16:"64px",20:"80px",32:"128px",64:"256px",128:"512px",round:"9999px"},H={0:"0px","01":"2px",1:"4px",2:"8px",3:"12px",4:"16px",5:"20px",6:"24px",7:"28px",8:"32px",9:"36px",10:"40px",12:"48px",14:"56px",16:"64px",20:"80px",32:"128px",64:"256px"},z={regular:"KHTeka",mono:"KHTekaMono"},P={regular:"400",medium:"500"},E={h1:"50px",h2:"44px",h3:"38px",h4:"32px",h5:"26px",h6:"20px",large:"16px",medium:"14px",small:"12px"},K={"h1-regular-mono":{lineHeight:"50px",letterSpacing:"-3px"},"h1-regular":{lineHeight:"50px",letterSpacing:"-1px"},"h1-medium":{lineHeight:"50px",letterSpacing:"-0.84px"},"h2-regular-mono":{lineHeight:"44px",letterSpacing:"-2.64px"},"h2-regular":{lineHeight:"44px",letterSpacing:"-0.88px"},"h2-medium":{lineHeight:"44px",letterSpacing:"-0.88px"},"h3-regular-mono":{lineHeight:"38px",letterSpacing:"-2.28px"},"h3-regular":{lineHeight:"38px",letterSpacing:"-0.76px"},"h3-medium":{lineHeight:"38px",letterSpacing:"-0.76px"},"h4-regular-mono":{lineHeight:"32px",letterSpacing:"-1.92px"},"h4-regular":{lineHeight:"32px",letterSpacing:"-0.32px"},"h4-medium":{lineHeight:"32px",letterSpacing:"-0.32px"},"h5-regular-mono":{lineHeight:"26px",letterSpacing:"-1.56px"},"h5-regular":{lineHeight:"26px",letterSpacing:"-0.26px"},"h5-medium":{lineHeight:"26px",letterSpacing:"-0.26px"},"h6-regular-mono":{lineHeight:"20px",letterSpacing:"-1.2px"},"h6-regular":{lineHeight:"20px",letterSpacing:"-0.6px"},"h6-medium":{lineHeight:"20px",letterSpacing:"-0.6px"},"lg-regular-mono":{lineHeight:"16px",letterSpacing:"-0.96px"},"lg-regular":{lineHeight:"18px",letterSpacing:"-0.16px"},"lg-medium":{lineHeight:"18px",letterSpacing:"-0.16px"},"md-regular-mono":{lineHeight:"14px",letterSpacing:"-0.84px"},"md-regular":{lineHeight:"16px",letterSpacing:"-0.14px"},"md-medium":{lineHeight:"16px",letterSpacing:"-0.14px"},"sm-regular-mono":{lineHeight:"12px",letterSpacing:"-0.72px"},"sm-regular":{lineHeight:"14px",letterSpacing:"-0.12px"},"sm-medium":{lineHeight:"14px",letterSpacing:"-0.12px"}},N={"ease-out-power-2":"cubic-bezier(0.23, 0.09, 0.08, 1.13)","ease-out-power-1":"cubic-bezier(0.12, 0.04, 0.2, 1.06)","ease-in-power-2":"cubic-bezier(0.92, -0.13, 0.77, 0.91)","ease-in-power-1":"cubic-bezier(0.88, -0.06, 0.8, 0.96)","ease-inout-power-2":"cubic-bezier(0.77, 0.09, 0.23, 1.13)","ease-inout-power-1":"cubic-bezier(0.88, 0.04, 0.12, 1.06)"},M={xl:"400ms",lg:"200ms",md:"125ms",sm:"75ms"},b={colors:A,fontFamily:z,fontWeight:P,textSize:E,typography:K,tokens:{core:x.core,theme:x.dark},borderRadius:T,spacing:H,durations:M,easings:N};var k="--apkt";function h(e){if(!e)return{};let r={};return r["font-family"]=e["--apkt-font-family"]??e["--w3m-font-family"]??"KHTeka",r.accent=e["--apkt-accent"]??e["--w3m-accent"]??"#0988F0",r["color-mix"]=e["--apkt-color-mix"]??e["--w3m-color-mix"]??"#000",r["color-mix-strength"]=e["--apkt-color-mix-strength"]??e["--w3m-color-mix-strength"]??0,r["font-size-master"]=e["--apkt-font-size-master"]??e["--w3m-font-size-master"]??"10px",r["border-radius-master"]=e["--apkt-border-radius-master"]??e["--w3m-border-radius-master"]??"4px",e["--apkt-z-index"]!==void 0?r["z-index"]=e["--apkt-z-index"]:e["--w3m-z-index"]!==void 0&&(r["z-index"]=e["--w3m-z-index"]),r}var g={createCSSVariables(e){let r={},t={};function o(c,a,n=""){for(let[i,l]of Object.entries(c)){let d=n?`${n}-${i}`:i;l&&typeof l=="object"&&Object.keys(l).length?(a[i]={},o(l,a[i],d)):typeof l=="string"&&(a[i]=`${k}-${d}`)}}function s(c,a){for(let[n,i]of Object.entries(c))i&&typeof i=="object"?(a[n]={},s(i,a[n])):typeof i=="string"&&(a[n]=`var(${i})`)}return o(e,r),s(r,t),{cssVariables:r,cssVariablesVarPrefix:t}},assignCSSVariables(e,r){let t={};function o(s,c,a){for(let[n,i]of Object.entries(s)){let l=a?`${a}-${n}`:n,d=c[n];i&&typeof i=="object"?o(i,d,l):typeof d=="string"&&(t[`${k}-${l}`]=d)}}return o(e,r),t},createRootStyles(e,r){let t={...b,tokens:{...b.tokens,theme:e==="light"?x.light:x.dark}},{cssVariables:o}=g.createCSSVariables(t),s=g.assignCSSVariables(o,t),c=g.generateW3MVariables(r),a=g.generateW3MOverrides(r),n=g.generateScaledVariables(r),i=g.generateBaseVariables(s),l={...s,...i,...c,...a,...n},d=g.applyColorMixToVariables(r,l),F={...l,...d};return`:root {${Object.entries(F).map(([C,v])=>`${C}:${v.replace("/[:;{}</>]/g","")};`).join("")}}`},generateW3MVariables(e){if(!e)return{};let r=h(e),t={};return t["--w3m-font-family"]=r["font-family"],t["--w3m-accent"]=r.accent,t["--w3m-color-mix"]=r["color-mix"],t["--w3m-color-mix-strength"]=`${r["color-mix-strength"]}%`,t["--w3m-font-size-master"]=r["font-size-master"],t["--w3m-border-radius-master"]=r["border-radius-master"],t},generateW3MOverrides(e){if(!e)return{};let r=h(e),t={};if(e["--apkt-accent"]||e["--w3m-accent"]){let o=r.accent;t["--apkt-tokens-core-iconAccentPrimary"]=o,t["--apkt-tokens-core-borderAccentPrimary"]=o,t["--apkt-tokens-core-textAccentPrimary"]=o,t["--apkt-tokens-core-backgroundAccentPrimary"]=o}return(e["--apkt-font-family"]||e["--w3m-font-family"])&&(t["--apkt-fontFamily-regular"]=r["font-family"]),r["z-index"]!==void 0&&(t["--apkt-tokens-core-zIndex"]=`${r["z-index"]}`),t},generateScaledVariables(e){if(!e)return{};let r=h(e),t={};if(e["--apkt-font-size-master"]||e["--w3m-font-size-master"]){let o=parseFloat(r["font-size-master"].replace("px",""));t["--apkt-textSize-h1"]=`${Number(o)*5}px`,t["--apkt-textSize-h2"]=`${Number(o)*4.4}px`,t["--apkt-textSize-h3"]=`${Number(o)*3.8}px`,t["--apkt-textSize-h4"]=`${Number(o)*3.2}px`,t["--apkt-textSize-h5"]=`${Number(o)*2.6}px`,t["--apkt-textSize-h6"]=`${Number(o)*2}px`,t["--apkt-textSize-large"]=`${Number(o)*1.6}px`,t["--apkt-textSize-medium"]=`${Number(o)*1.4}px`,t["--apkt-textSize-small"]=`${Number(o)*1.2}px`}if(e["--apkt-border-radius-master"]||e["--w3m-border-radius-master"]){let o=parseFloat(r["border-radius-master"].replace("px",""));t["--apkt-borderRadius-1"]=`${Number(o)}px`,t["--apkt-borderRadius-2"]=`${Number(o)*2}px`,t["--apkt-borderRadius-3"]=`${Number(o)*3}px`,t["--apkt-borderRadius-4"]=`${Number(o)*4}px`,t["--apkt-borderRadius-5"]=`${Number(o)*5}px`,t["--apkt-borderRadius-6"]=`${Number(o)*6}px`,t["--apkt-borderRadius-8"]=`${Number(o)*8}px`,t["--apkt-borderRadius-16"]=`${Number(o)*16}px`,t["--apkt-borderRadius-20"]=`${Number(o)*20}px`,t["--apkt-borderRadius-32"]=`${Number(o)*32}px`,t["--apkt-borderRadius-64"]=`${Number(o)*64}px`,t["--apkt-borderRadius-128"]=`${Number(o)*128}px`}return t},generateColorMixCSS(e,r){if(!e?.["--w3m-color-mix"]||!e["--w3m-color-mix-strength"])return"";let t=e["--w3m-color-mix"],o=e["--w3m-color-mix-strength"];if(!o||o===0)return"";let s=Object.keys(r||{}).filter(a=>{let n=a.includes("-tokens-core-background")||a.includes("-tokens-core-text")||a.includes("-tokens-core-border")||a.includes("-tokens-core-foreground")||a.includes("-tokens-core-icon")||a.includes("-tokens-theme-background")||a.includes("-tokens-theme-text")||a.includes("-tokens-theme-border")||a.includes("-tokens-theme-foreground")||a.includes("-tokens-theme-icon"),i=a.includes("-borderRadius-")||a.includes("-spacing-")||a.includes("-textSize-")||a.includes("-fontFamily-")||a.includes("-fontWeight-")||a.includes("-typography-")||a.includes("-duration-")||a.includes("-ease-")||a.includes("-path-")||a.includes("-width-")||a.includes("-height-")||a.includes("-visual-size-")||a.includes("-modal-width")||a.includes("-cover");return n&&!i});return s.length===0?"":` @supports (background: color-mix(in srgb, white 50%, black)) {
      :root {
        ${s.map(a=>{let n=r?.[a]||"";return n.includes("color-mix")||n.startsWith("#")||n.startsWith("rgb")?`${a}: color-mix(in srgb, ${t} ${o}%, ${n});`:`${a}: color-mix(in srgb, ${t} ${o}%, var(${a}-base, ${n}));`}).join("")}
      }
    }`},generateBaseVariables(e){let r={},t=e["--apkt-tokens-theme-backgroundPrimary"];t&&(r["--apkt-tokens-theme-backgroundPrimary-base"]=t);let o=e["--apkt-tokens-core-backgroundAccentPrimary"];return o&&(r["--apkt-tokens-core-backgroundAccentPrimary-base"]=o),r},applyColorMixToVariables(e,r){let t={};r?.["--apkt-tokens-theme-backgroundPrimary"]&&(t["--apkt-tokens-theme-backgroundPrimary"]="var(--apkt-tokens-theme-backgroundPrimary-base)"),r?.["--apkt-tokens-core-backgroundAccentPrimary"]&&(t["--apkt-tokens-core-backgroundAccentPrimary"]="var(--apkt-tokens-core-backgroundAccentPrimary-base)");let o=h(e),s=o["color-mix"],c=o["color-mix-strength"];if(!c||c===0)return t;let a=Object.keys(r||{}).filter(n=>{let i=n.includes("-tokens-core-background")||n.includes("-tokens-core-text")||n.includes("-tokens-core-border")||n.includes("-tokens-core-foreground")||n.includes("-tokens-core-icon")||n.includes("-tokens-theme-background")||n.includes("-tokens-theme-text")||n.includes("-tokens-theme-border")||n.includes("-tokens-theme-foreground")||n.includes("-tokens-theme-icon")||n.includes("-tokens-theme-overlay"),l=n.includes("-borderRadius-")||n.includes("-spacing-")||n.includes("-textSize-")||n.includes("-fontFamily-")||n.includes("-fontWeight-")||n.includes("-typography-")||n.includes("-duration-")||n.includes("-ease-")||n.includes("-path-")||n.includes("-width-")||n.includes("-height-")||n.includes("-visual-size-")||n.includes("-modal-width")||n.includes("-cover");return i&&!l});return a.length===0||a.forEach(n=>{let i=r?.[n]||"";n.endsWith("-base")||(n==="--apkt-tokens-theme-backgroundPrimary"||n==="--apkt-tokens-core-backgroundAccentPrimary"?t[n]=`color-mix(in srgb, ${s} ${c}%, var(${n}-base))`:i.includes("color-mix")||i.startsWith("#")||i.startsWith("rgb")?t[n]=`color-mix(in srgb, ${s} ${c}%, ${i})`:t[n]=`color-mix(in srgb, ${s} ${c}%, var(${n}-base, ${i}))`)}),t}},{cssVariablesVarPrefix:_}=g.createCSSVariables(b);var y=w`
  div,
  span,
  iframe,
  a,
  img,
  form,
  button,
  label,
  *::after,
  *::before {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
    font-style: normal;
    text-rendering: optimizeSpeed;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    -webkit-tap-highlight-color: transparent;
    backface-visibility: hidden;
  }

  :host {
    font-family: var(--apkt-fontFamily-regular);
  }
`,J=w`
  button,
  a {
    cursor: pointer;
    display: flex;
    justify-content: center;
    align-items: center;
    position: relative;

    will-change: background-color, color, border, box-shadow, width, height, transform, opacity;
    outline: none;
    border: none;
    text-decoration: none;
    transition:
      background-color var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2),
      color var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2),
      border var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2),
      box-shadow var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2),
      width var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2),
      height var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2),
      transform var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2),
      opacity var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2),
      scale var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2),
      border-radius var(--apkt-durations-lg) var(--apkt-easings-ease-out-power-2);
    will-change:
      background-color, color, border, box-shadow, width, height, transform, opacity, scale,
      border-radius;
  }

  a:active:not([disabled]),
  button:active:not([disabled]) {
    scale: 0.975;
    transform-origin: center;
  }

  button:disabled {
    cursor: default;
  }

  input {
    border: none;
    outline: none;
    appearance: none;
  }
`;var f={getSpacingStyles(e,r){if(Array.isArray(e))return e[r]?`var(--apkt-spacing-${e[r]})`:void 0;if(typeof e=="string")return`var(--apkt-spacing-${e})`},getFormattedDate(e){return new Intl.DateTimeFormat("en-US",{month:"short",day:"numeric"}).format(e)},formatCurrency(e=0,r={}){let t=Number(e);return isNaN(t)?"$0.00":new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:2,...r}).format(t)},getHostName(e){try{return new URL(e).hostname}catch{return""}},getTruncateString({string:e,charsStart:r,charsEnd:t,truncate:o}){return e.length<=r+t?e:o==="end"?`${e.substring(0,r)}...`:o==="start"?`...${e.substring(e.length-t)}`:`${e.substring(0,Math.floor(r))}...${e.substring(e.length-Math.floor(t))}`},generateAvatarColors(e){let t=e.toLowerCase().replace(/^0x/iu,"").replace(/[^a-f0-9]/gu,"").substring(0,6).padEnd(6,"0"),o=this.hexToRgb(t),s=getComputedStyle(document.documentElement).getPropertyValue("--w3m-border-radius-master"),a=100-3*Number(s?.replace("px","")),n=`${a}% ${a}% at 65% 40%`,i=[];for(let l=0;l<5;l+=1){let d=this.tintColor(o,.15*l);i.push(`rgb(${d[0]}, ${d[1]}, ${d[2]})`)}return`
    --local-color-1: ${i[0]};
    --local-color-2: ${i[1]};
    --local-color-3: ${i[2]};
    --local-color-4: ${i[3]};
    --local-color-5: ${i[4]};
    --local-radial-circle: ${n}
   `},hexToRgb(e){let r=parseInt(e,16),t=r>>16&255,o=r>>8&255,s=r&255;return[t,o,s]},tintColor(e,r){let[t,o,s]=e,c=Math.round(t+(255-t)*r),a=Math.round(o+(255-o)*r),n=Math.round(s+(255-s)*r);return[c,a,n]},isNumber(e){return{number:/^[0-9]+$/u}.number.test(e)},getColorTheme(e){return e||(typeof window<"u"&&window.matchMedia&&typeof window.matchMedia=="function"?window.matchMedia("(prefers-color-scheme: dark)")?.matches?"dark":"light":"dark")},splitBalance(e){let r=e.split(".");return r.length===2?[r[0],r[1]]:["0","00"]},roundNumber(e,r,t){return e.toString().length>=r?Number(e).toFixed(t):e},cssDurationToNumber(e){return e.endsWith("s")?Number(e.replace("s",""))*1e3:e.endsWith("ms")?Number(e.replace("ms","")):0},maskInput({value:e,decimals:r,integers:t}){if(e=e.replace(",","."),e===".")return"0.";let[o="",s]=e.split(".").map(d=>d.replace(/[^0-9]/gu,"")),c=t?o.substring(0,t):o,a=c.length===2?String(Number(c)):c,n=typeof r=="number"?s?.substring(0,r):s,i=typeof r!="number"||r>0;return(typeof n=="string"&&i?[a,n].join("."):a)??""},capitalize(e){return e?e.charAt(0).toUpperCase()+e.slice(1):""}};function D(e,r){let{kind:t,elements:o}=r;return{kind:t,elements:o,finisher(s){customElements.get(e)||customElements.define(e,s)}}}function W(e,r){return customElements.get(e)||customElements.define(e,r),r}function S(e){return function(t){return typeof t=="function"?W(e,t):D(e,t)}}import{css as R}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";var $=R`
  :host {
    display: flex;
    width: inherit;
    height: inherit;
    box-sizing: border-box;
  }
`;var u=function(e,r,t,o){var s=arguments.length,c=s<3?r:o===null?o=Object.getOwnPropertyDescriptor(r,t):o,a;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")c=Reflect.decorate(e,r,t,o);else for(var n=e.length-1;n>=0;n--)(a=e[n])&&(c=(s<3?a(c):s>3?a(r,t,c):a(r,t))||c);return s>3&&c&&Object.defineProperty(r,t,c),c},p=class extends B{render(){return this.style.cssText=`
      flex-direction: ${this.flexDirection};
      flex-wrap: ${this.flexWrap};
      flex-basis: ${this.flexBasis};
      flex-grow: ${this.flexGrow};
      flex-shrink: ${this.flexShrink};
      align-items: ${this.alignItems};
      justify-content: ${this.justifyContent};
      column-gap: ${this.columnGap&&`var(--apkt-spacing-${this.columnGap})`};
      row-gap: ${this.rowGap&&`var(--apkt-spacing-${this.rowGap})`};
      gap: ${this.gap&&`var(--apkt-spacing-${this.gap})`};
      padding-top: ${this.padding&&f.getSpacingStyles(this.padding,0)};
      padding-right: ${this.padding&&f.getSpacingStyles(this.padding,1)};
      padding-bottom: ${this.padding&&f.getSpacingStyles(this.padding,2)};
      padding-left: ${this.padding&&f.getSpacingStyles(this.padding,3)};
      margin-top: ${this.margin&&f.getSpacingStyles(this.margin,0)};
      margin-right: ${this.margin&&f.getSpacingStyles(this.margin,1)};
      margin-bottom: ${this.margin&&f.getSpacingStyles(this.margin,2)};
      margin-left: ${this.margin&&f.getSpacingStyles(this.margin,3)};
      width: ${this.width};
    `,I`<slot></slot>`}};p.styles=[y,$];u([m()],p.prototype,"flexDirection",void 0);u([m()],p.prototype,"flexWrap",void 0);u([m()],p.prototype,"flexBasis",void 0);u([m()],p.prototype,"flexGrow",void 0);u([m()],p.prototype,"flexShrink",void 0);u([m()],p.prototype,"alignItems",void 0);u([m()],p.prototype,"justifyContent",void 0);u([m()],p.prototype,"columnGap",void 0);u([m()],p.prototype,"rowGap",void 0);u([m()],p.prototype,"gap",void 0);u([m()],p.prototype,"padding",void 0);u([m()],p.prototype,"margin",void 0);u([m()],p.prototype,"width",void 0);p=u([S("wui-flex")],p);export{p as WuiFlex};
//# sourceMappingURL=wui-flex.mjs.map