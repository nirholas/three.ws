/* esm.sh - @reown/appkit-scaffold-ui@1.8.17-wc-circular-dependencies-fix.0/w3m-modal */
import __Process$ from "/vendor/cdn/esm.sh/node/process.mjs";
import{LitElement as Xt,html as ne}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as qt,state as A}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as Qt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{ApiController as G,ChainController as R,ConnectorController as Ie,ModalController as W,ModalUtil as Zt,OptionsController as se,RouterController as O,SIWXUtil as Jt,SnackController as eo,SwapController as to,ThemeController as oo}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{UiHelperUtil as io,customElement as He,initializeTheming as ro,vars as Ne}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-card.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import{LitElement as je,html as Ke}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as Me}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{AlertController as q}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Ye}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-alertbar.mjs";import{css as Ve}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var pe=Ve`
  :host {
    display: block;
    position: absolute;
    top: ${({spacing:t})=>t[3]};
    left: ${({spacing:t})=>t[4]};
    right: ${({spacing:t})=>t[4]};
    opacity: 0;
    pointer-events: none;
  }
`;var me=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},Ge={info:{backgroundColor:"fg-350",iconColor:"fg-325",icon:"info"},success:{backgroundColor:"success-glass-reown-020",iconColor:"success-125",icon:"checkmark"},warning:{backgroundColor:"warning-glass-reown-020",iconColor:"warning-100",icon:"warningCircle"},error:{backgroundColor:"error-glass-reown-020",iconColor:"error-125",icon:"warning"}},z=class extends je{constructor(){super(),this.unsubscribe=[],this.open=q.state.open,this.onOpen(!0),this.unsubscribe.push(q.subscribeKey("open",e=>{this.open=e,this.onOpen(!1)}))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){let{message:e,variant:o}=q.state,r=Ge[o];return Ke`
      <wui-alertbar
        message=${e}
        backgroundColor=${r?.backgroundColor}
        iconColor=${r?.iconColor}
        icon=${r?.icon}
        type=${o}
      ></wui-alertbar>
    `}onOpen(e){this.open?(this.animate([{opacity:0,transform:"scale(0.85)"},{opacity:1,transform:"scale(1)"}],{duration:150,fill:"forwards",easing:"ease"}),this.style.cssText="pointer-events: auto"):e||(this.animate([{opacity:1,transform:"scale(1)"},{opacity:0,transform:"scale(0.85)"}],{duration:150,fill:"forwards",easing:"ease"}),this.style.cssText="pointer-events: none")}};z.styles=pe;me([Me()],z.prototype,"open",void 0);z=me([Ye("w3m-alertbar")],z);import{LitElement as ot,html as b}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as C}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as we}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{AssetController as it,AssetUtil as Z,ChainController as j,ConnectorController as rt,EventsController as fe,ModalUtil as at,OptionsController as J,RouterController as d}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as nt,vars as ge}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon-button.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-select.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-tag.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";var y={ACCOUNT_TABS:[{label:"Tokens"},{label:"Activity"}],SECURE_SITE_ORIGIN:(typeof __Process$<"u"&&typeof __Process$.env<"u"?__Process$.env.NEXT_PUBLIC_SECURE_SITE_ORIGIN:void 0)||"https://secure.walletconnect.org",VIEW_DIRECTION:{Next:"next",Prev:"prev"},ANIMATION_DURATIONS:{HeaderText:120,ModalHeight:150,ViewTransition:150},VIEWS_WITH_LEGAL_FOOTER:["Connect","ConnectWallets","OnRampTokenSelect","OnRampFiatSelect","OnRampProviders"],VIEWS_WITH_DEFAULT_FOOTER:["Networks"]};import{LitElement as qe,html as Qe}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as ue}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as Ze}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{ChainController as Je}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{PayController as V}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-pay.mjs";import{customElement as et}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{css as Xe}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var de=Xe`
  wui-image {
    border-radius: ${({borderRadius:t})=>t.round};
  }

  .transfers-badge {
    background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
    border: 1px solid ${({tokens:t})=>t.theme.foregroundSecondary};
    border-radius: ${({borderRadius:t})=>t[4]};
  }
`;var Q=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},T=class extends qe{constructor(){super(),this.unsubscribe=[],this.paymentAsset=V.state.paymentAsset,this.amount=V.state.amount,this.unsubscribe.push(V.subscribeKey("paymentAsset",e=>{this.paymentAsset=e}),V.subscribeKey("amount",e=>{this.amount=e}))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){let o=Je.getAllRequestedCaipNetworks().find(r=>r.caipNetworkId===this.paymentAsset.network);return Qe`<wui-flex
      alignItems="center"
      gap="1"
      .padding=${["1","2","1","1"]}
      class="transfers-badge"
    >
      <wui-image src=${Ze(this.paymentAsset.metadata.logoURI)} size="xl"></wui-image>
      <wui-text variant="lg-regular" color="primary">
        ${this.amount} ${this.paymentAsset.metadata.symbol}
      </wui-text>
      <wui-text variant="sm-regular" color="secondary">
        on ${o?.name??"Unknown"}
      </wui-text>
    </wui-flex>`}};T.styles=[de];Q([ue()],T.prototype,"paymentAsset",void 0);Q([ue()],T.prototype,"amount",void 0);T=Q([et("w3m-pay-header")],T);import{css as tt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var he=tt`
  :host {
    height: 60px;
  }

  :host > wui-flex {
    box-sizing: border-box;
    background-color: var(--local-header-background-color);
  }

  wui-text {
    background-color: var(--local-header-background-color);
  }

  wui-flex.w3m-header-title {
    transform: translateY(0);
    opacity: 1;
  }

  wui-flex.w3m-header-title[view-direction='prev'] {
    animation:
      slide-down-out 120ms forwards ${({easings:t})=>t["ease-out-power-2"]},
      slide-down-in 120ms forwards ${({easings:t})=>t["ease-out-power-2"]};
    animation-delay: 0ms, 200ms;
  }

  wui-flex.w3m-header-title[view-direction='next'] {
    animation:
      slide-up-out 120ms forwards ${({easings:t})=>t["ease-out-power-2"]},
      slide-up-in 120ms forwards ${({easings:t})=>t["ease-out-power-2"]};
    animation-delay: 0ms, 200ms;
  }

  wui-icon-button[data-hidden='true'] {
    opacity: 0 !important;
    pointer-events: none;
  }

  @keyframes slide-up-out {
    from {
      transform: translateY(0px);
      opacity: 1;
    }
    to {
      transform: translateY(3px);
      opacity: 0;
    }
  }

  @keyframes slide-up-in {
    from {
      transform: translateY(-3px);
      opacity: 0;
    }
    to {
      transform: translateY(0);
      opacity: 1;
    }
  }

  @keyframes slide-down-out {
    from {
      transform: translateY(0px);
      opacity: 1;
    }
    to {
      transform: translateY(-3px);
      opacity: 0;
    }
  }

  @keyframes slide-down-in {
    from {
      transform: translateY(3px);
      opacity: 0;
    }
    to {
      transform: translateY(0);
      opacity: 1;
    }
  }
`;var x=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},st=["SmartSessionList"],lt={PayWithExchange:ge.tokens.theme.foregroundPrimary};function ve(){let t=d.state.data?.connector?.name,e=d.state.data?.wallet?.name,o=d.state.data?.network?.name,r=e??t,a=rt.getConnectors(),i=a.length===1&&a[0]?.id==="w3m-email",n=j.getAccountData()?.socialProvider,l=n?n.charAt(0).toUpperCase()+n.slice(1):"Connect Social";return{Connect:`Connect ${i?"Email":""} Wallet`,Create:"Create Wallet",ChooseAccountName:void 0,Account:void 0,AccountSettings:void 0,AllWallets:"All Wallets",ApproveTransaction:"Approve Transaction",BuyInProgress:"Buy",UsageExceeded:"Usage Exceeded",ConnectingExternal:r??"Connect Wallet",ConnectingWalletConnect:r??"WalletConnect",ConnectingWalletConnectBasic:"WalletConnect",ConnectingSiwe:"Sign In",Convert:"Convert",ConvertSelectToken:"Select token",ConvertPreview:"Preview Convert",Downloads:r?`Get ${r}`:"Downloads",EmailLogin:"Email Login",EmailVerifyOtp:"Confirm Email",EmailVerifyDevice:"Register Device",GetWallet:"Get a Wallet",Networks:"Choose Network",OnRampProviders:"Choose Provider",OnRampActivity:"Activity",OnRampTokenSelect:"Select Token",OnRampFiatSelect:"Select Currency",Pay:"How you pay",ProfileWallets:"Wallets",SwitchNetwork:o??"Switch Network",Transactions:"Activity",UnsupportedChain:"Switch Network",UpgradeEmailWallet:"Upgrade Your Wallet",UpdateEmailWallet:"Edit Email",UpdateEmailPrimaryOtp:"Confirm Current Email",UpdateEmailSecondaryOtp:"Confirm New Email",WhatIsABuy:"What is Buy?",RegisterAccountName:"Choose Name",RegisterAccountNameSuccess:"",WalletReceive:"Receive",WalletCompatibleNetworks:"Compatible Networks",Swap:"Swap",SwapSelectToken:"Select Token",SwapPreview:"Preview Swap",WalletSend:"Send",WalletSendPreview:"Review Send",WalletSendSelectToken:"Select Token",WalletSendConfirmed:"Confirmed",WhatIsANetwork:"What is a network?",WhatIsAWallet:"What is a Wallet?",ConnectWallets:"Connect Wallet",ConnectSocials:"All Socials",ConnectingSocial:l,ConnectingMultiChain:"Select Chain",ConnectingFarcaster:"Farcaster",SwitchActiveChain:"Switch Chain",SmartSessionCreated:void 0,SmartSessionList:"Smart Sessions",SIWXSignMessage:"Sign In",PayLoading:"Processing payment...",PayQuote:"Payment Quote",DataCapture:"Profile",DataCaptureOtpConfirm:"Confirm Email",FundWallet:"Fund Wallet",PayWithExchange:"Deposit from Exchange",PayWithExchangeSelectAsset:"Select Asset",SmartAccountSettings:"Smart Account Settings"}}var f=class extends ot{constructor(){super(),this.unsubscribe=[],this.heading=ve()[d.state.view],this.network=j.state.activeCaipNetwork,this.networkImage=Z.getNetworkImage(this.network),this.showBack=!1,this.prevHistoryLength=1,this.view=d.state.view,this.viewDirection="",this.unsubscribe.push(it.subscribeNetworkImages(()=>{this.networkImage=Z.getNetworkImage(this.network)}),d.subscribeKey("view",e=>{setTimeout(()=>{this.view=e,this.heading=ve()[e]},y.ANIMATION_DURATIONS.HeaderText),this.onViewChange(),this.onHistoryChange()}),j.subscribeKey("activeCaipNetwork",e=>{this.network=e,this.networkImage=Z.getNetworkImage(this.network)}))}disconnectCallback(){this.unsubscribe.forEach(e=>e())}render(){let e=lt[d.state.view]??ge.tokens.theme.backgroundPrimary;return this.style.setProperty("--local-header-background-color",e),b`
      <wui-flex
        .padding=${["0","4","0","4"]}
        justifyContent="space-between"
        alignItems="center"
      >
        ${this.leftHeaderTemplate()} ${this.titleTemplate()} ${this.rightHeaderTemplate()}
      </wui-flex>
    `}onWalletHelp(){fe.sendEvent({type:"track",event:"CLICK_WALLET_HELP"}),d.push("WhatIsAWallet")}async onClose(){await at.safeClose()}rightHeaderTemplate(){let e=J?.state?.features?.smartSessions;return d.state.view!=="Account"||!e?this.closeButtonTemplate():b`<wui-flex>
      <wui-icon-button
        icon="clock"
        size="lg"
        iconSize="lg"
        type="neutral"
        variant="primary"
        @click=${()=>d.push("SmartSessionList")}
        data-testid="w3m-header-smart-sessions"
      ></wui-icon-button>
      ${this.closeButtonTemplate()}
    </wui-flex> `}closeButtonTemplate(){return b`
      <wui-icon-button
        icon="close"
        size="lg"
        type="neutral"
        variant="primary"
        iconSize="lg"
        @click=${this.onClose.bind(this)}
        data-testid="w3m-header-close"
      ></wui-icon-button>
    `}titleTemplate(){if(this.view==="PayQuote")return b`<w3m-pay-header></w3m-pay-header>`;let e=st.includes(this.view);return b`
      <wui-flex
        view-direction="${this.viewDirection}"
        class="w3m-header-title"
        alignItems="center"
        gap="2"
      >
        <wui-text
          display="inline"
          variant="lg-regular"
          color="primary"
          data-testid="w3m-header-text"
        >
          ${this.heading}
        </wui-text>
        ${e?b`<wui-tag variant="accent" size="md">Beta</wui-tag>`:null}
      </wui-flex>
    `}leftHeaderTemplate(){let{view:e}=d.state,o=e==="Connect",r=J.state.enableEmbedded,a=e==="ApproveTransaction",i=e==="ConnectingSiwe",n=e==="Account",l=J.state.enableNetworkSwitch,w=a||i||o&&r;return n&&l?b`<wui-select
        id="dynamic"
        data-testid="w3m-account-select-network"
        active-network=${we(this.network?.name)}
        @click=${this.onNetworks.bind(this)}
        imageSrc=${we(this.networkImage)}
      ></wui-select>`:this.showBack&&!w?b`<wui-icon-button
        data-testid="header-back"
        id="dynamic"
        icon="chevronLeft"
        size="lg"
        iconSize="lg"
        type="neutral"
        variant="primary"
        @click=${this.onGoBack.bind(this)}
      ></wui-icon-button>`:b`<wui-icon-button
      data-hidden=${!o}
      id="dynamic"
      icon="helpCircle"
      size="lg"
      iconSize="lg"
      type="neutral"
      variant="primary"
      @click=${this.onWalletHelp.bind(this)}
    ></wui-icon-button>`}onNetworks(){this.isAllowedNetworkSwitch()&&(fe.sendEvent({type:"track",event:"CLICK_NETWORKS"}),d.push("Networks"))}isAllowedNetworkSwitch(){let e=j.getAllRequestedCaipNetworks(),o=e?e.length>1:!1,r=e?.find(({id:a})=>a===this.network?.id);return o||!r}onViewChange(){let{history:e}=d.state,o=y.VIEW_DIRECTION.Next;e.length<this.prevHistoryLength&&(o=y.VIEW_DIRECTION.Prev),this.prevHistoryLength=e.length,this.viewDirection=o}async onHistoryChange(){let{history:e}=d.state,o=this.shadowRoot?.querySelector("#dynamic");e.length>1&&!this.showBack&&o?(await o.animate([{opacity:1},{opacity:0}],{duration:200,fill:"forwards",easing:"ease"}).finished,this.showBack=!0,o.animate([{opacity:0},{opacity:1}],{duration:200,fill:"forwards",easing:"ease"})):e.length<=1&&this.showBack&&o&&(await o.animate([{opacity:1},{opacity:0}],{duration:200,fill:"forwards",easing:"ease"}).finished,this.showBack=!1,o.animate([{opacity:0},{opacity:1}],{duration:200,fill:"forwards",easing:"ease"}))}onGoBack(){d.goBack()}};f.styles=he;x([C()],f.prototype,"heading",void 0);x([C()],f.prototype,"network",void 0);x([C()],f.prototype,"networkImage",void 0);x([C()],f.prototype,"showBack",void 0);x([C()],f.prototype,"prevHistoryLength",void 0);x([C()],f.prototype,"view",void 0);x([C()],f.prototype,"viewDirection",void 0);f=x([nt("w3m-header")],f);import{LitElement as pt,html as mt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as dt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{SnackController as I}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as ut}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-snackbar.mjs";import{css as ct}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";var ye=ct`
  :host {
    display: block;
    position: absolute;
    opacity: 0;
    pointer-events: none;
    top: 11px;
    left: 50%;
    width: max-content;
  }
`;var be=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},K=class extends pt{constructor(){super(),this.unsubscribe=[],this.timeout=void 0,this.open=I.state.open,this.unsubscribe.push(I.subscribeKey("open",e=>{this.open=e,this.onOpen()}))}disconnectedCallback(){clearTimeout(this.timeout),this.unsubscribe.forEach(e=>e())}render(){let{message:e,variant:o}=I.state;return mt` <wui-snackbar message=${e} variant=${o}></wui-snackbar> `}onOpen(){clearTimeout(this.timeout),this.open?(this.animate([{opacity:0,transform:"translateX(-50%) scale(0.85)"},{opacity:1,transform:"translateX(-50%) scale(1)"}],{duration:150,fill:"forwards",easing:"ease"}),this.timeout&&clearTimeout(this.timeout),I.state.autoClose&&(this.timeout=setTimeout(()=>I.hide(),2500))):this.animate([{opacity:1,transform:"translateX(-50%) scale(1)"},{opacity:0,transform:"translateX(-50%) scale(0.85)"}],{duration:150,fill:"forwards",easing:"ease"})}};K.styles=ye;be([dt()],K.prototype,"open",void 0);K=be([ut("w3m-snackbar")],K);import{LitElement as wt,html as Ce}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as ft,state as vt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ModalController as gt,RouterController as yt,TooltipController as k}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as bt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import{css as ht}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";var xe=ht`
  :host {
    width: 100%;
    display: block;
  }
`;var ee=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},N=class extends wt{constructor(){super(),this.unsubscribe=[],this.text="",this.open=k.state.open,this.unsubscribe.push(yt.subscribeKey("view",()=>{k.hide()}),gt.subscribeKey("open",e=>{e||k.hide()}),k.subscribeKey("open",e=>{this.open=e}))}disconnectedCallback(){this.unsubscribe.forEach(e=>e()),k.hide()}render(){return Ce`
      <div
        @pointermove=${this.onMouseEnter.bind(this)}
        @pointerleave=${this.onMouseLeave.bind(this)}
      >
        ${this.renderChildren()}
      </div>
    `}renderChildren(){return Ce`<slot></slot> `}onMouseEnter(){let e=this.getBoundingClientRect();if(!this.open){let o=document.querySelector("w3m-modal"),r={width:e.width,height:e.height,left:e.left,top:e.top};if(o){let a=o.getBoundingClientRect();r.left=e.left-(window.innerWidth-a.width)/2,r.top=e.top-(window.innerHeight-a.height)/2}k.showTooltip({message:this.text,triggerRect:r,variant:"shade"})}}onMouseLeave(e){this.contains(e.relatedTarget)||k.hide()}};N.styles=[xe];ee([ft()],N.prototype,"text",void 0);ee([vt()],N.prototype,"open",void 0);N=ee([bt("w3m-tooltip-trigger")],N);import{LitElement as Ct,html as kt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as M}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{TooltipController as _}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as St}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{css as xt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var ke=xt`
  :host {
    pointer-events: none;
  }

  :host > wui-flex {
    display: var(--w3m-tooltip-display);
    opacity: var(--w3m-tooltip-opacity);
    padding: 9px ${({spacing:t})=>t[3]} 10px ${({spacing:t})=>t[3]};
    border-radius: ${({borderRadius:t})=>t[3]};
    color: ${({tokens:t})=>t.theme.backgroundPrimary};
    position: absolute;
    top: var(--w3m-tooltip-top);
    left: var(--w3m-tooltip-left);
    transform: translate(calc(-50% + var(--w3m-tooltip-parent-width)), calc(-100% - 8px));
    max-width: calc(var(--apkt-modal-width) - ${({spacing:t})=>t[5]});
    transition: opacity ${({durations:t})=>t.lg}
      ${({easings:t})=>t["ease-out-power-2"]};
    will-change: opacity;
    opacity: 0;
    animation-duration: ${({durations:t})=>t.xl};
    animation-timing-function: ${({easings:t})=>t["ease-out-power-2"]};
    animation-name: fade-in;
    animation-fill-mode: forwards;
  }

  :host([data-variant='shade']) > wui-flex {
    background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
  }

  :host([data-variant='shade']) > wui-flex > wui-text {
    color: ${({tokens:t})=>t.theme.textSecondary};
  }

  :host([data-variant='fill']) > wui-flex {
    background-color: ${({tokens:t})=>t.theme.backgroundPrimary};
    border: 1px solid ${({tokens:t})=>t.theme.borderPrimary};
  }

  wui-icon {
    position: absolute;
    width: 12px !important;
    height: 4px !important;
    color: ${({tokens:t})=>t.theme.foregroundPrimary};
  }

  wui-icon[data-placement='top'] {
    bottom: 0px;
    left: 50%;
    transform: translate(-50%, 95%);
  }

  wui-icon[data-placement='bottom'] {
    top: 0;
    left: 50%;
    transform: translate(-50%, -95%) rotate(180deg);
  }

  wui-icon[data-placement='right'] {
    top: 50%;
    left: 0;
    transform: translate(-65%, -50%) rotate(90deg);
  }

  wui-icon[data-placement='left'] {
    top: 50%;
    right: 0%;
    transform: translate(65%, -50%) rotate(270deg);
  }

  @keyframes fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
`;var L=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},S=class extends Ct{constructor(){super(),this.unsubscribe=[],this.open=_.state.open,this.message=_.state.message,this.triggerRect=_.state.triggerRect,this.variant=_.state.variant,this.unsubscribe.push(_.subscribe(e=>{this.open=e.open,this.message=e.message,this.triggerRect=e.triggerRect,this.variant=e.variant}))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){this.dataset.variant=this.variant;let e=this.triggerRect.top,o=this.triggerRect.left;return this.style.cssText=`
    --w3m-tooltip-top: ${e}px;
    --w3m-tooltip-left: ${o}px;
    --w3m-tooltip-parent-width: ${this.triggerRect.width/2}px;
    --w3m-tooltip-display: ${this.open?"flex":"none"};
    --w3m-tooltip-opacity: ${this.open?1:0};
    `,kt`<wui-flex>
      <wui-icon data-placement="top" size="inherit" name="cursor"></wui-icon>
      <wui-text color="primary" variant="sm-regular">${this.message}</wui-text>
    </wui-flex>`}};S.styles=[ke];L([M()],S.prototype,"open",void 0);L([M()],S.prototype,"message",void 0);L([M()],S.prototype,"triggerRect",void 0);L([M()],S.prototype,"variant",void 0);S=L([St("w3m-tooltip")],S);import{ConstantsUtil as Et}from"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{OptionsController as te,RouterController as $t}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";var E={getTabsByNamespace(t){return!!t&&t===Et.CHAIN.EVM?te.state.remoteFeatures?.activity===!1?y.ACCOUNT_TABS.filter(o=>o.label!=="Activity"):y.ACCOUNT_TABS:[]},isValidReownName(t){return/^[a-zA-Z0-9]+$/gu.test(t)},isValidEmail(t){return/^[^\s@]+@[^\s@]+\.[^\s@]+$/gu.test(t)},validateReownName(t){return t.replace(/\^/gu,"").toLowerCase().replace(/[^a-zA-Z0-9]/gu,"")},hasFooter(){let t=$t.state.view;if(y.VIEWS_WITH_LEGAL_FOOTER.includes(t)){let{termsConditionsUrl:e,privacyPolicyUrl:o}=te.state,r=te.state.features?.legalCheckbox;return!(!e&&!o||r)}return y.VIEWS_WITH_DEFAULT_FOOTER.includes(t)}};import{LitElement as zt,html as D}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as Oe}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{EventsController as Vt,RouterController as ie}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as jt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import{LitElement as Wt,html as P}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as Ot}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{OptionsController as $}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as At}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-ux-by-reown.mjs";import{css as Rt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Se=Rt`
  :host wui-ux-by-reown {
    padding-top: 0;
  }

  :host wui-ux-by-reown.branding-only {
    padding-top: ${({spacing:t})=>t[3]};
  }

  a {
    text-decoration: none;
    color: ${({tokens:t})=>t.core.textAccentPrimary};
    font-weight: 500;
  }
`;var Ee=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},Y=class extends Wt{constructor(){super(),this.unsubscribe=[],this.remoteFeatures=$.state.remoteFeatures,this.unsubscribe.push($.subscribeKey("remoteFeatures",e=>this.remoteFeatures=e))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){let{termsConditionsUrl:e,privacyPolicyUrl:o}=$.state,r=$.state.features?.legalCheckbox;return!e&&!o||r?P`
        <wui-flex flexDirection="column"> ${this.reownBrandingTemplate(!0)} </wui-flex>
      `:P`
      <wui-flex flexDirection="column">
        <wui-flex .padding=${["4","3","3","3"]} justifyContent="center">
          <wui-text color="secondary" variant="md-regular" align="center">
            By connecting your wallet, you agree to our <br />
            ${this.termsTemplate()} ${this.andTemplate()} ${this.privacyTemplate()}
          </wui-text>
        </wui-flex>
        ${this.reownBrandingTemplate()}
      </wui-flex>
    `}andTemplate(){let{termsConditionsUrl:e,privacyPolicyUrl:o}=$.state;return e&&o?"and":""}termsTemplate(){let{termsConditionsUrl:e}=$.state;return e?P`<a href=${e} target="_blank" rel="noopener noreferrer"
      >Terms of Service</a
    >`:null}privacyTemplate(){let{privacyPolicyUrl:e}=$.state;return e?P`<a href=${e} target="_blank" rel="noopener noreferrer"
      >Privacy Policy</a
    >`:null}reownBrandingTemplate(e=!1){return this.remoteFeatures?.reownBranding?e?P`<wui-ux-by-reown class="branding-only"></wui-ux-by-reown>`:P`<wui-ux-by-reown></wui-ux-by-reown>`:null}};Y.styles=[Se];Ee([Ot()],Y.prototype,"remoteFeatures",void 0);Y=Ee([At("w3m-legal-footer")],Y);import{LitElement as It,html as Re}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{ChainController as Nt,EventsController as _t,OptionsController as Lt,RouterController as Dt,getPreferredAccountType as Ht}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Bt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-link.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{W3mFrameRpcConstants as Ut}from"/vendor/cdn/esm.sh/@reown/appkit-wallet@1.8.17-wc-circular-dependencies-fix.0/es2022/utils.mjs";import{css as Pt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";var $e=Pt``;var Tt=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},oe=class extends It{render(){let{termsConditionsUrl:e,privacyPolicyUrl:o}=Lt.state;return!e&&!o?null:Re`
      <wui-flex
        .padding=${["4","3","3","3"]}
        flexDirection="column"
        alignItems="center"
        justifyContent="center"
        gap="3"
      >
        <wui-text color="secondary" variant="md-regular" align="center">
          We work with the best providers to give you the lowest fees and best support. More options
          coming soon!
        </wui-text>

        ${this.howDoesItWorkTemplate()}
      </wui-flex>
    `}howDoesItWorkTemplate(){return Re` <wui-link @click=${this.onWhatIsBuy.bind(this)}>
      <wui-icon size="xs" color="accent-primary" slot="iconLeft" name="helpCircle"></wui-icon>
      How does it work?
    </wui-link>`}onWhatIsBuy(){_t.sendEvent({type:"track",event:"SELECT_WHAT_IS_A_BUY",properties:{isSmartAccount:Ht(Nt.state.activeChain)===Ut.ACCOUNT_TYPES.SMART_ACCOUNT}}),Dt.push("WhatIsABuy")}};oe.styles=[$e];oe=Tt([Bt("w3m-onramp-providers-footer")],oe);import{css as Ft}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var We=Ft`
  :host {
    display: block;
  }

  div.container {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    overflow: hidden;
    height: auto;
    display: block;
  }

  div.container[status='hide'] {
    animation: fade-out;
    animation-duration: var(--apkt-duration-dynamic);
    animation-timing-function: ${({easings:t})=>t["ease-out-power-2"]};
    animation-fill-mode: both;
    animation-delay: 0s;
  }

  div.container[status='show'] {
    animation: fade-in;
    animation-duration: var(--apkt-duration-dynamic);
    animation-timing-function: ${({easings:t})=>t["ease-out-power-2"]};
    animation-fill-mode: both;
    animation-delay: var(--apkt-duration-dynamic);
  }

  @keyframes fade-in {
    from {
      opacity: 0;
      filter: blur(6px);
    }
    to {
      opacity: 1;
      filter: blur(0px);
    }
  }

  @keyframes fade-out {
    from {
      opacity: 1;
      filter: blur(0px);
    }
    to {
      opacity: 0;
      filter: blur(6px);
    }
  }
`;var re=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},H=class extends zt{constructor(){super(...arguments),this.resizeObserver=void 0,this.unsubscribe=[],this.status="hide",this.view=ie.state.view}firstUpdated(){this.status=E.hasFooter()?"show":"hide",this.unsubscribe.push(ie.subscribeKey("view",e=>{this.view=e,this.status=E.hasFooter()?"show":"hide",this.status==="hide"&&document.documentElement.style.setProperty("--apkt-footer-height","0px")})),this.resizeObserver=new ResizeObserver(e=>{for(let o of e)if(o.target===this.getWrapper()){let r=`${o.contentRect.height}px`;document.documentElement.style.setProperty("--apkt-footer-height",r)}}),this.resizeObserver.observe(this.getWrapper())}render(){return D`
      <div class="container" status=${this.status}>${this.templatePageContainer()}</div>
    `}templatePageContainer(){return E.hasFooter()?D` ${this.templateFooter()}`:null}templateFooter(){switch(this.view){case"Networks":return this.templateNetworksFooter();case"Connect":case"ConnectWallets":case"OnRampFiatSelect":case"OnRampTokenSelect":return D`<w3m-legal-footer></w3m-legal-footer>`;case"OnRampProviders":return D`<w3m-onramp-providers-footer></w3m-onramp-providers-footer>`;default:return null}}templateNetworksFooter(){return D` <wui-flex
      class="footer-in"
      padding="3"
      flexDirection="column"
      gap="3"
      alignItems="center"
    >
      <wui-text variant="md-regular" color="secondary" align="center">
        Your connected wallet may not support some of the networks available for this dApp
      </wui-text>
      <wui-link @click=${this.onNetworkHelp.bind(this)}>
        <wui-icon size="sm" color="accent-primary" slot="iconLeft" name="helpCircle"></wui-icon>
        What is a network
      </wui-link>
    </wui-flex>`}onNetworkHelp(){Vt.sendEvent({type:"track",event:"CLICK_NETWORK_HELP"}),ie.push("WhatIsANetwork")}getWrapper(){return this.shadowRoot?.querySelector("div.container")}};H.styles=[We];re([Oe()],H.prototype,"status",void 0);re([Oe()],H.prototype,"view",void 0);H=re([jt("w3m-footer")],H);import{LitElement as Mt,html as s}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as Pe}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{RouterController as B}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Yt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import{css as Kt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Ae=Kt`
  :host {
    display: block;
    width: inherit;
  }
`;var ae=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},U=class extends Mt{constructor(){super(),this.unsubscribe=[],this.viewState=B.state.view,this.history=B.state.history.join(","),this.unsubscribe.push(B.subscribeKey("view",()=>{this.history=B.state.history.join(","),document.documentElement.style.setProperty("--apkt-duration-dynamic","var(--apkt-durations-lg)")}))}disconnectedCallback(){this.unsubscribe.forEach(e=>e()),document.documentElement.style.setProperty("--apkt-duration-dynamic","0s")}render(){return s`${this.templatePageContainer()}`}templatePageContainer(){return s`<w3m-router-container
      history=${this.history}
      .setView=${()=>{this.viewState=B.state.view}}
    >
      ${this.viewTemplate(this.viewState)}
    </w3m-router-container>`}viewTemplate(e){switch(e){case"AccountSettings":return s`<w3m-account-settings-view></w3m-account-settings-view>`;case"Account":return s`<w3m-account-view></w3m-account-view>`;case"AllWallets":return s`<w3m-all-wallets-view></w3m-all-wallets-view>`;case"ApproveTransaction":return s`<w3m-approve-transaction-view></w3m-approve-transaction-view>`;case"BuyInProgress":return s`<w3m-buy-in-progress-view></w3m-buy-in-progress-view>`;case"ChooseAccountName":return s`<w3m-choose-account-name-view></w3m-choose-account-name-view>`;case"Connect":return s`<w3m-connect-view></w3m-connect-view>`;case"Create":return s`<w3m-connect-view walletGuide="explore"></w3m-connect-view>`;case"ConnectingWalletConnect":return s`<w3m-connecting-wc-view></w3m-connecting-wc-view>`;case"ConnectingWalletConnectBasic":return s`<w3m-connecting-wc-basic-view></w3m-connecting-wc-basic-view>`;case"ConnectingExternal":return s`<w3m-connecting-external-view></w3m-connecting-external-view>`;case"ConnectingSiwe":return s`<w3m-connecting-siwe-view></w3m-connecting-siwe-view>`;case"ConnectWallets":return s`<w3m-connect-wallets-view></w3m-connect-wallets-view>`;case"ConnectSocials":return s`<w3m-connect-socials-view></w3m-connect-socials-view>`;case"ConnectingSocial":return s`<w3m-connecting-social-view></w3m-connecting-social-view>`;case"DataCapture":return s`<w3m-data-capture-view></w3m-data-capture-view>`;case"DataCaptureOtpConfirm":return s`<w3m-data-capture-otp-confirm-view></w3m-data-capture-otp-confirm-view>`;case"Downloads":return s`<w3m-downloads-view></w3m-downloads-view>`;case"EmailLogin":return s`<w3m-email-login-view></w3m-email-login-view>`;case"EmailVerifyOtp":return s`<w3m-email-verify-otp-view></w3m-email-verify-otp-view>`;case"EmailVerifyDevice":return s`<w3m-email-verify-device-view></w3m-email-verify-device-view>`;case"GetWallet":return s`<w3m-get-wallet-view></w3m-get-wallet-view>`;case"Networks":return s`<w3m-networks-view></w3m-networks-view>`;case"SwitchNetwork":return s`<w3m-network-switch-view></w3m-network-switch-view>`;case"ProfileWallets":return s`<w3m-profile-wallets-view></w3m-profile-wallets-view>`;case"Transactions":return s`<w3m-transactions-view></w3m-transactions-view>`;case"OnRampProviders":return s`<w3m-onramp-providers-view></w3m-onramp-providers-view>`;case"OnRampTokenSelect":return s`<w3m-onramp-token-select-view></w3m-onramp-token-select-view>`;case"OnRampFiatSelect":return s`<w3m-onramp-fiat-select-view></w3m-onramp-fiat-select-view>`;case"UpgradeEmailWallet":return s`<w3m-upgrade-wallet-view></w3m-upgrade-wallet-view>`;case"UpdateEmailWallet":return s`<w3m-update-email-wallet-view></w3m-update-email-wallet-view>`;case"UpdateEmailPrimaryOtp":return s`<w3m-update-email-primary-otp-view></w3m-update-email-primary-otp-view>`;case"UpdateEmailSecondaryOtp":return s`<w3m-update-email-secondary-otp-view></w3m-update-email-secondary-otp-view>`;case"UnsupportedChain":return s`<w3m-unsupported-chain-view></w3m-unsupported-chain-view>`;case"Swap":return s`<w3m-swap-view></w3m-swap-view>`;case"SwapSelectToken":return s`<w3m-swap-select-token-view></w3m-swap-select-token-view>`;case"SwapPreview":return s`<w3m-swap-preview-view></w3m-swap-preview-view>`;case"WalletSend":return s`<w3m-wallet-send-view></w3m-wallet-send-view>`;case"WalletSendSelectToken":return s`<w3m-wallet-send-select-token-view></w3m-wallet-send-select-token-view>`;case"WalletSendPreview":return s`<w3m-wallet-send-preview-view></w3m-wallet-send-preview-view>`;case"WalletSendConfirmed":return s`<w3m-send-confirmed-view></w3m-send-confirmed-view>`;case"WhatIsABuy":return s`<w3m-what-is-a-buy-view></w3m-what-is-a-buy-view>`;case"WalletReceive":return s`<w3m-wallet-receive-view></w3m-wallet-receive-view>`;case"WalletCompatibleNetworks":return s`<w3m-wallet-compatible-networks-view></w3m-wallet-compatible-networks-view>`;case"WhatIsAWallet":return s`<w3m-what-is-a-wallet-view></w3m-what-is-a-wallet-view>`;case"ConnectingMultiChain":return s`<w3m-connecting-multi-chain-view></w3m-connecting-multi-chain-view>`;case"WhatIsANetwork":return s`<w3m-what-is-a-network-view></w3m-what-is-a-network-view>`;case"ConnectingFarcaster":return s`<w3m-connecting-farcaster-view></w3m-connecting-farcaster-view>`;case"SwitchActiveChain":return s`<w3m-switch-active-chain-view></w3m-switch-active-chain-view>`;case"RegisterAccountName":return s`<w3m-register-account-name-view></w3m-register-account-name-view>`;case"RegisterAccountNameSuccess":return s`<w3m-register-account-name-success-view></w3m-register-account-name-success-view>`;case"SmartSessionCreated":return s`<w3m-smart-session-created-view></w3m-smart-session-created-view>`;case"SmartSessionList":return s`<w3m-smart-session-list-view></w3m-smart-session-list-view>`;case"SIWXSignMessage":return s`<w3m-siwx-sign-message-view></w3m-siwx-sign-message-view>`;case"Pay":return s`<w3m-pay-view></w3m-pay-view>`;case"PayLoading":return s`<w3m-pay-loading-view></w3m-pay-loading-view>`;case"PayQuote":return s`<w3m-pay-quote-view></w3m-pay-quote-view>`;case"FundWallet":return s`<w3m-fund-wallet-view></w3m-fund-wallet-view>`;case"PayWithExchange":return s`<w3m-deposit-from-exchange-view></w3m-deposit-from-exchange-view>`;case"PayWithExchangeSelectAsset":return s`<w3m-deposit-from-exchange-select-asset-view></w3m-deposit-from-exchange-select-asset-view>`;case"UsageExceeded":return s`<w3m-usage-exceeded-view></w3m-usage-exceeded-view>`;case"SmartAccountSettings":return s`<w3m-smart-account-settings-view></w3m-smart-account-settings-view>`;default:return s`<w3m-connect-view></w3m-connect-view>`}}};U.styles=[Ae];ae([Pe()],U.prototype,"viewState",void 0);ae([Pe()],U.prototype,"history",void 0);U=ae([Yt("w3m-router")],U);import{css as Gt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Te=Gt`
  :host {
    z-index: ${({tokens:t})=>t.core.zIndex};
    display: block;
    backface-visibility: hidden;
    will-change: opacity;
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    pointer-events: none;
    opacity: 0;
    background-color: ${({tokens:t})=>t.theme.overlay};
    backdrop-filter: blur(0px);
    transition:
      opacity ${({durations:t})=>t.lg} ${({easings:t})=>t["ease-out-power-2"]},
      backdrop-filter ${({durations:t})=>t.lg}
        ${({easings:t})=>t["ease-out-power-2"]};
    will-change: opacity;
  }

  :host(.open) {
    opacity: 1;
    backdrop-filter: blur(8px);
  }

  :host(.appkit-modal) {
    position: relative;
    pointer-events: unset;
    background: none;
    width: 100%;
    opacity: 1;
  }

  wui-card {
    max-width: var(--apkt-modal-width);
    width: 100%;
    position: relative;
    outline: none;
    transform: translateY(4px);
    box-shadow: 0 2px 8px 0 rgba(0, 0, 0, 0.05);
    transition:
      transform ${({durations:t})=>t.lg}
        ${({easings:t})=>t["ease-out-power-2"]},
      border-radius ${({durations:t})=>t.lg}
        ${({easings:t})=>t["ease-out-power-1"]},
      background-color ${({durations:t})=>t.lg}
        ${({easings:t})=>t["ease-out-power-1"]},
      box-shadow ${({durations:t})=>t.lg}
        ${({easings:t})=>t["ease-out-power-1"]};
    will-change: border-radius, background-color, transform, box-shadow;
    background-color: ${({tokens:t})=>t.theme.backgroundPrimary};
    padding: var(--local-modal-padding);
    box-sizing: border-box;
  }

  :host(.open) wui-card {
    transform: translateY(0px);
  }

  wui-card::before {
    z-index: 1;
    pointer-events: none;
    content: '';
    position: absolute;
    inset: 0;
    border-radius: clamp(0px, var(--apkt-borderRadius-8), 44px);
    transition: box-shadow ${({durations:t})=>t.lg}
      ${({easings:t})=>t["ease-out-power-2"]};
    transition-delay: ${({durations:t})=>t.md};
    will-change: box-shadow;
  }

  :host([data-mobile-fullscreen='true']) wui-card::before {
    border-radius: 0px;
  }

  :host([data-border='true']) wui-card::before {
    box-shadow: inset 0px 0px 0px 4px ${({tokens:t})=>t.theme.foregroundSecondary};
  }

  :host([data-border='false']) wui-card::before {
    box-shadow: inset 0px 0px 0px 1px ${({tokens:t})=>t.theme.borderPrimaryDark};
  }

  :host([data-border='true']) wui-card {
    animation:
      fade-in ${({durations:t})=>t.lg} ${({easings:t})=>t["ease-out-power-2"]},
      card-background-border var(--apkt-duration-dynamic)
        ${({easings:t})=>t["ease-out-power-2"]};
    animation-fill-mode: backwards, both;
    animation-delay: var(--apkt-duration-dynamic);
  }

  :host([data-border='false']) wui-card {
    animation:
      fade-in ${({durations:t})=>t.lg} ${({easings:t})=>t["ease-out-power-2"]},
      card-background-default var(--apkt-duration-dynamic)
        ${({easings:t})=>t["ease-out-power-2"]};
    animation-fill-mode: backwards, both;
    animation-delay: 0s;
  }

  :host(.appkit-modal) wui-card {
    max-width: var(--apkt-modal-width);
  }

  wui-card[shake='true'] {
    animation:
      fade-in ${({durations:t})=>t.lg} ${({easings:t})=>t["ease-out-power-2"]},
      w3m-shake ${({durations:t})=>t.xl}
        ${({easings:t})=>t["ease-out-power-2"]};
  }

  wui-flex {
    overflow-x: hidden;
    overflow-y: auto;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
  }

  @media (max-height: 700px) and (min-width: 431px) {
    wui-flex {
      align-items: flex-start;
    }

    wui-card {
      margin: var(--apkt-spacing-6) 0px;
    }
  }

  @media (max-width: 430px) {
    :host([data-mobile-fullscreen='true']) {
      height: 100dvh;
    }
    :host([data-mobile-fullscreen='true']) wui-flex {
      align-items: stretch;
    }
    :host([data-mobile-fullscreen='true']) wui-card {
      max-width: 100%;
      height: 100%;
      border-radius: 0;
      border: none;
    }
    :host(:not([data-mobile-fullscreen='true'])) wui-flex {
      align-items: flex-end;
    }

    :host(:not([data-mobile-fullscreen='true'])) wui-card {
      max-width: 100%;
      border-bottom: none;
    }

    :host(:not([data-mobile-fullscreen='true'])) wui-card[data-embedded='true'] {
      border-bottom-left-radius: clamp(0px, var(--apkt-borderRadius-8), 44px);
      border-bottom-right-radius: clamp(0px, var(--apkt-borderRadius-8), 44px);
    }

    :host(:not([data-mobile-fullscreen='true'])) wui-card:not([data-embedded='true']) {
      border-bottom-left-radius: 0px;
      border-bottom-right-radius: 0px;
    }

    wui-card[shake='true'] {
      animation: w3m-shake 0.5s ${({easings:t})=>t["ease-out-power-2"]};
    }
  }

  @keyframes fade-in {
    0% {
      transform: scale(0.99) translateY(4px);
    }
    100% {
      transform: scale(1) translateY(0);
    }
  }

  @keyframes w3m-shake {
    0% {
      transform: scale(1) rotate(0deg);
    }
    20% {
      transform: scale(1) rotate(-1deg);
    }
    40% {
      transform: scale(1) rotate(1.5deg);
    }
    60% {
      transform: scale(1) rotate(-1.5deg);
    }
    80% {
      transform: scale(1) rotate(1deg);
    }
    100% {
      transform: scale(1) rotate(0deg);
    }
  }

  @keyframes card-background-border {
    from {
      background-color: ${({tokens:t})=>t.theme.backgroundPrimary};
    }
    to {
      background-color: ${({tokens:t})=>t.theme.foregroundSecondary};
    }
  }

  @keyframes card-background-default {
    from {
      background-color: ${({tokens:t})=>t.theme.foregroundSecondary};
    }
    to {
      background-color: ${({tokens:t})=>t.theme.backgroundPrimary};
    }
  }
`;var v=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},_e="scroll-lock",ao={PayWithExchange:"0",PayWithExchangeSelectAsset:"0",Pay:"0",PayQuote:"0",PayLoading:"0"},u=class extends Xt{constructor(){super(),this.unsubscribe=[],this.abortController=void 0,this.hasPrefetched=!1,this.enableEmbedded=se.state.enableEmbedded,this.open=W.state.open,this.caipAddress=R.state.activeCaipAddress,this.caipNetwork=R.state.activeCaipNetwork,this.shake=W.state.shake,this.filterByNamespace=Ie.state.filterByNamespace,this.padding=Ne.spacing[1],this.mobileFullScreen=se.state.enableMobileFullScreen,this.initializeTheming(),G.prefetchAnalyticsConfig(),this.unsubscribe.push(W.subscribeKey("open",e=>e?this.onOpen():this.onClose()),W.subscribeKey("shake",e=>this.shake=e),R.subscribeKey("activeCaipNetwork",e=>this.onNewNetwork(e)),R.subscribeKey("activeCaipAddress",e=>this.onNewAddress(e)),se.subscribeKey("enableEmbedded",e=>this.enableEmbedded=e),Ie.subscribeKey("filterByNamespace",e=>{this.filterByNamespace!==e&&!R.getAccountData(e)?.caipAddress&&(G.fetchRecommendedWallets(),this.filterByNamespace=e)}),O.subscribeKey("view",()=>{this.dataset.border=E.hasFooter()?"true":"false",this.padding=ao[O.state.view]??Ne.spacing[1]}))}firstUpdated(){if(this.dataset.border=E.hasFooter()?"true":"false",this.mobileFullScreen&&this.setAttribute("data-mobile-fullscreen","true"),this.caipAddress){if(this.enableEmbedded){W.close(),this.prefetch();return}this.onNewAddress(this.caipAddress)}this.open&&this.onOpen(),this.enableEmbedded&&this.prefetch()}disconnectedCallback(){this.unsubscribe.forEach(e=>e()),this.onRemoveKeyboardListener()}render(){return this.style.setProperty("--local-modal-padding",this.padding),this.enableEmbedded?ne`${this.contentTemplate()}
        <w3m-tooltip></w3m-tooltip> `:this.open?ne`
          <wui-flex @click=${this.onOverlayClick.bind(this)} data-testid="w3m-modal-overlay">
            ${this.contentTemplate()}
          </wui-flex>
          <w3m-tooltip></w3m-tooltip>
        `:null}contentTemplate(){return ne` <wui-card
      shake="${this.shake}"
      data-embedded="${Qt(this.enableEmbedded)}"
      role="alertdialog"
      aria-modal="true"
      tabindex="0"
      data-testid="w3m-modal-card"
    >
      <w3m-header></w3m-header>
      <w3m-router></w3m-router>
      <w3m-footer></w3m-footer>
      <w3m-snackbar></w3m-snackbar>
      <w3m-alertbar></w3m-alertbar>
    </wui-card>`}async onOverlayClick(e){if(e.target===e.currentTarget){if(this.mobileFullScreen)return;await this.handleClose()}}async handleClose(){await Zt.safeClose()}initializeTheming(){let{themeVariables:e,themeMode:o}=oo.state,r=io.getColorTheme(o);ro(e,r)}onClose(){this.open=!1,this.classList.remove("open"),this.onScrollUnlock(),eo.hide(),this.onRemoveKeyboardListener()}onOpen(){this.open=!0,this.classList.add("open"),this.onScrollLock(),this.onAddKeyboardListener()}onScrollLock(){let e=document.createElement("style");e.dataset.w3m=_e,e.textContent=`
      body {
        touch-action: none;
        overflow: hidden;
        overscroll-behavior: contain;
      }
      w3m-modal {
        pointer-events: auto;
      }
    `,document.head.appendChild(e)}onScrollUnlock(){let e=document.head.querySelector(`style[data-w3m="${_e}"]`);e&&e.remove()}onAddKeyboardListener(){this.abortController=new AbortController;let e=this.shadowRoot?.querySelector("wui-card");e?.focus(),window.addEventListener("keydown",o=>{if(o.key==="Escape")this.handleClose();else if(o.key==="Tab"){let{tagName:r}=o.target;r&&!r.includes("W3M-")&&!r.includes("WUI-")&&e?.focus()}},this.abortController)}onRemoveKeyboardListener(){this.abortController?.abort(),this.abortController=void 0}async onNewAddress(e){let o=R.state.isSwitchingNamespace,r=O.state.view==="ProfileWallets";!e&&!o&&!r&&W.close(),await Jt.initializeIfEnabled(e),this.caipAddress=e,R.setIsSwitchingNamespace(!1)}onNewNetwork(e){let r=this.caipNetwork?.caipNetworkId?.toString(),a=e?.caipNetworkId?.toString(),i=r!==a,n=O.state.view==="UnsupportedChain",l=W.state.open,w=!1;this.enableEmbedded&&O.state.view==="SwitchNetwork"&&(w=!0),i&&to.resetState(),l&&n&&(w=!0),w&&O.state.view!=="SIWXSignMessage"&&O.goBack(),this.caipNetwork=e}prefetch(){this.hasPrefetched||(G.prefetch(),G.fetchWalletsByPage({page:1}),this.hasPrefetched=!0)}};u.styles=Te;v([qt({type:Boolean})],u.prototype,"enableEmbedded",void 0);v([A()],u.prototype,"open",void 0);v([A()],u.prototype,"caipAddress",void 0);v([A()],u.prototype,"caipNetwork",void 0);v([A()],u.prototype,"shake",void 0);v([A()],u.prototype,"filterByNamespace",void 0);v([A()],u.prototype,"padding",void 0);v([A()],u.prototype,"mobileFullScreen",void 0);var Le=class extends u{};Le=v([He("w3m-modal")],Le);var De=class extends u{};De=v([He("appkit-modal")],De);import{LitElement as lo,html as co}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{RouterController as po}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as mo}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-button.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{css as no}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Be=no`
  .icon-box {
    width: 64px;
    height: 64px;
    border-radius: ${({borderRadius:t})=>t[5]};
    background-color: ${({colors:t})=>t.semanticError010};
  }
`;var so=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},le=class extends lo{constructor(){super()}render(){return co`
      <wui-flex
        flexDirection="column"
        alignItems="center"
        gap="4"
        .padding="${["1","3","4","3"]}"
      >
        <wui-flex justifyContent="center" alignItems="center" class="icon-box">
          <wui-icon size="xxl" color="error" name="warningCircle"></wui-icon>
        </wui-flex>

        <wui-text variant="lg-medium" color="primary" align="center">
          The app isn't responding as expected
        </wui-text>
        <wui-text variant="md-regular" color="secondary" align="center">
          Try again or reach out to the app team for help.
        </wui-text>

        <wui-button
          variant="neutral-secondary"
          size="md"
          @click=${this.onTryAgainClick.bind(this)}
          data-testid="w3m-usage-exceeded-button"
        >
          <wui-icon color="inherit" slot="iconLeft" name="refresh"></wui-icon>
          Try Again
        </wui-button>
      </wui-flex>
    `}onTryAgainClick(){po.goBack()}};le.styles=Be;le=so([mo("w3m-usage-exceeded-view")],le);import{LitElement as ho,html as wo}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as m}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as ce}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{AdapterController as fo,EventsController as vo,RouterController as go}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as yo}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-list-wallet.mjs";import{css as uo}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Ue=uo`
  :host {
    width: 100%;
  }
`;var p=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},c=class extends ho{constructor(){super(...arguments),this.hasImpressionSent=!1,this.walletImages=[],this.imageSrc="",this.name="",this.size="md",this.tabIdx=void 0,this.disabled=!1,this.showAllWallets=!1,this.loading=!1,this.loadingSpinnerColor="accent-100",this.rdnsId="",this.displayIndex=void 0,this.walletRank=void 0,this.namespaces=[]}connectedCallback(){super.connectedCallback()}disconnectedCallback(){super.disconnectedCallback(),this.cleanupIntersectionObserver()}updated(e){super.updated(e),(e.has("name")||e.has("imageSrc")||e.has("walletRank"))&&(this.hasImpressionSent=!1),e.has("walletRank")&&this.walletRank&&!this.intersectionObserver&&this.setupIntersectionObserver()}setupIntersectionObserver(){this.intersectionObserver=new IntersectionObserver(e=>{e.forEach(o=>{o.isIntersecting&&!this.loading&&!this.hasImpressionSent&&this.sendImpressionEvent()})},{threshold:.1}),this.intersectionObserver.observe(this)}cleanupIntersectionObserver(){this.intersectionObserver&&(this.intersectionObserver.disconnect(),this.intersectionObserver=void 0)}sendImpressionEvent(){!this.name||this.hasImpressionSent||!this.walletRank||(this.hasImpressionSent=!0,(this.rdnsId||this.name)&&vo.sendWalletImpressionEvent({name:this.name,walletRank:this.walletRank,rdnsId:this.rdnsId,view:go.state.view,displayIndex:this.displayIndex}))}handleGetWalletNamespaces(){return Object.keys(fo.state.adapters).length>1?this.namespaces:[]}render(){return wo`
      <wui-list-wallet
        .walletImages=${this.walletImages}
        imageSrc=${ce(this.imageSrc)}
        name=${this.name}
        size=${ce(this.size)}
        tagLabel=${ce(this.tagLabel)}
        .tagVariant=${this.tagVariant}
        .walletIcon=${this.walletIcon}
        .tabIdx=${this.tabIdx}
        .disabled=${this.disabled}
        .showAllWallets=${this.showAllWallets}
        .loading=${this.loading}
        loadingSpinnerColor=${this.loadingSpinnerColor}
        .namespaces=${this.handleGetWalletNamespaces()}
      ></wui-list-wallet>
    `}};c.styles=Ue;p([m({type:Array})],c.prototype,"walletImages",void 0);p([m()],c.prototype,"imageSrc",void 0);p([m()],c.prototype,"name",void 0);p([m()],c.prototype,"size",void 0);p([m()],c.prototype,"tagLabel",void 0);p([m()],c.prototype,"tagVariant",void 0);p([m()],c.prototype,"walletIcon",void 0);p([m()],c.prototype,"tabIdx",void 0);p([m({type:Boolean})],c.prototype,"disabled",void 0);p([m({type:Boolean})],c.prototype,"showAllWallets",void 0);p([m({type:Boolean})],c.prototype,"loading",void 0);p([m({type:String})],c.prototype,"loadingSpinnerColor",void 0);p([m()],c.prototype,"rdnsId",void 0);p([m()],c.prototype,"displayIndex",void 0);p([m()],c.prototype,"walletRank",void 0);p([m({type:Array})],c.prototype,"namespaces",void 0);c=p([yo("w3m-list-wallet")],c);import{LitElement as xo,html as Co}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as F,state as X}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as ze}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{OptionsController as ko}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{UiHelperUtil as So,customElement as Eo}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import{css as bo}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Fe=bo`
  :host {
    --local-duration-height: 0s;
    --local-duration: ${({durations:t})=>t.lg};
    --local-transition: ${({easings:t})=>t["ease-out-power-2"]};
  }

  .container {
    display: block;
    overflow: hidden;
    overflow: hidden;
    position: relative;
    height: var(--local-container-height);
    transition: height var(--local-duration-height) var(--local-transition);
    will-change: height, padding-bottom;
  }

  .container[data-mobile-fullscreen='true'] {
    overflow: scroll;
  }

  .page {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    width: 100%;
    height: auto;
    width: inherit;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    background-color: ${({tokens:t})=>t.theme.backgroundPrimary};
    border-bottom-left-radius: var(--local-border-bottom-radius);
    border-bottom-right-radius: var(--local-border-bottom-radius);
    transition: border-bottom-left-radius var(--local-duration) var(--local-transition);
  }

  .page[data-mobile-fullscreen='true'] {
    height: 100%;
  }

  .page-content {
    display: flex;
    flex-direction: column;
    min-height: 100%;
  }

  .footer {
    height: var(--apkt-footer-height);
  }

  div.page[view-direction^='prev-'] .page-content {
    animation:
      slide-left-out var(--local-duration) forwards var(--local-transition),
      slide-left-in var(--local-duration) forwards var(--local-transition);
    animation-delay: 0ms, var(--local-duration, ${({durations:t})=>t.lg});
  }

  div.page[view-direction^='next-'] .page-content {
    animation:
      slide-right-out var(--local-duration) forwards var(--local-transition),
      slide-right-in var(--local-duration) forwards var(--local-transition);
    animation-delay: 0ms, var(--local-duration, ${({durations:t})=>t.lg});
  }

  @keyframes slide-left-out {
    from {
      transform: translateX(0px) scale(1);
      opacity: 1;
      filter: blur(0px);
    }
    to {
      transform: translateX(8px) scale(0.99);
      opacity: 0;
      filter: blur(4px);
    }
  }

  @keyframes slide-left-in {
    from {
      transform: translateX(-8px) scale(0.99);
      opacity: 0;
      filter: blur(4px);
    }
    to {
      transform: translateX(0) translateY(0) scale(1);
      opacity: 1;
      filter: blur(0px);
    }
  }

  @keyframes slide-right-out {
    from {
      transform: translateX(0px) scale(1);
      opacity: 1;
      filter: blur(0px);
    }
    to {
      transform: translateX(-8px) scale(0.99);
      opacity: 0;
      filter: blur(4px);
    }
  }

  @keyframes slide-right-in {
    from {
      transform: translateX(8px) scale(0.99);
      opacity: 0;
      filter: blur(4px);
    }
    to {
      transform: translateX(0) translateY(0) scale(1);
      opacity: 1;
      filter: blur(0px);
    }
  }
`;var g=function(t,e,o,r){var a=arguments.length,i=a<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,o):r,n;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(t,e,o,r);else for(var l=t.length-1;l>=0;l--)(n=t[l])&&(i=(a<3?n(i):a>3?n(e,o,i):n(e,o))||i);return a>3&&i&&Object.defineProperty(e,o,i),i},$o=60,h=class extends xo{constructor(){super(...arguments),this.resizeObserver=void 0,this.transitionDuration="0.15s",this.transitionFunction="",this.history="",this.view="",this.setView=void 0,this.viewDirection="",this.historyState="",this.previousHeight="0px",this.mobileFullScreen=ko.state.enableMobileFullScreen,this.onViewportResize=()=>{this.updateContainerHeight()}}updated(e){if(e.has("history")){let o=this.history;this.historyState!==""&&this.historyState!==o&&this.onViewChange(o)}e.has("transitionDuration")&&this.style.setProperty("--local-duration",this.transitionDuration),e.has("transitionFunction")&&this.style.setProperty("--local-transition",this.transitionFunction)}firstUpdated(){this.transitionFunction&&this.style.setProperty("--local-transition",this.transitionFunction),this.style.setProperty("--local-duration",this.transitionDuration),this.historyState=this.history,this.resizeObserver=new ResizeObserver(e=>{for(let o of e)if(o.target===this.getWrapper()){let r=o.contentRect.height,a=parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--apkt-footer-height")||"0");if(this.mobileFullScreen){let i=window.visualViewport?.height||window.innerHeight,n=this.getHeaderHeight();r=i-n-a,this.style.setProperty("--local-border-bottom-radius","0px")}else r=r+a,this.style.setProperty("--local-border-bottom-radius",a?"var(--apkt-borderRadius-5)":"0px");this.style.setProperty("--local-container-height",`${r}px`),this.previousHeight!=="0px"&&this.style.setProperty("--local-duration-height",this.transitionDuration),this.previousHeight=`${r}px`}}),this.resizeObserver.observe(this.getWrapper()),this.updateContainerHeight(),window.addEventListener("resize",this.onViewportResize),window.visualViewport?.addEventListener("resize",this.onViewportResize)}disconnectedCallback(){let e=this.getWrapper();e&&this.resizeObserver&&this.resizeObserver.unobserve(e),window.removeEventListener("resize",this.onViewportResize),window.visualViewport?.removeEventListener("resize",this.onViewportResize)}render(){return Co`
      <div class="container" data-mobile-fullscreen="${ze(this.mobileFullScreen)}">
        <div
          class="page"
          data-mobile-fullscreen="${ze(this.mobileFullScreen)}"
          view-direction="${this.viewDirection}"
        >
          <div class="page-content">
            <slot></slot>
          </div>
        </div>
      </div>
    `}onViewChange(e){let o=e.split(",").filter(Boolean),r=this.historyState.split(",").filter(Boolean),a=r.length,i=o.length,n=o[o.length-1]||"",l=So.cssDurationToNumber(this.transitionDuration),w="";i>a?w="next":i<a?w="prev":i===a&&o[i-1]!==r[a-1]&&(w="next"),this.viewDirection=`${w}-${n}`,setTimeout(()=>{this.historyState=e,this.setView?.(n)},l),setTimeout(()=>{this.viewDirection=""},l*2)}getWrapper(){return this.shadowRoot?.querySelector("div.page")}updateContainerHeight(){let e=this.getWrapper();if(!e)return;let o=parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--apkt-footer-height")||"0"),r=0;if(this.mobileFullScreen){let a=window.visualViewport?.height||window.innerHeight,i=this.getHeaderHeight();r=a-i-o,this.style.setProperty("--local-border-bottom-radius","0px")}else r=e.getBoundingClientRect().height+o,this.style.setProperty("--local-border-bottom-radius",o?"var(--apkt-borderRadius-5)":"0px");this.style.setProperty("--local-container-height",`${r}px`),this.previousHeight!=="0px"&&this.style.setProperty("--local-duration-height",this.transitionDuration),this.previousHeight=`${r}px`}getHeaderHeight(){return $o}};h.styles=[Fe];g([F({type:String})],h.prototype,"transitionDuration",void 0);g([F({type:String})],h.prototype,"transitionFunction",void 0);g([F({type:String})],h.prototype,"history",void 0);g([F({type:String})],h.prototype,"view",void 0);g([F({attribute:!1})],h.prototype,"setView",void 0);g([X()],h.prototype,"viewDirection",void 0);g([X()],h.prototype,"historyState",void 0);g([X()],h.prototype,"previousHeight",void 0);g([X()],h.prototype,"mobileFullScreen",void 0);h=g([Eo("w3m-router-container")],h);export{De as AppKitModal,c as W3mListWallet,Le as W3mModal,u as W3mModalBase,h as W3mRouterContainer,le as W3mUsageExceededView};
//# sourceMappingURL=w3m-modal.mjs.map