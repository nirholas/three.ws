/* esm.sh - @reown/appkit-scaffold-ui@1.8.17-wc-circular-dependencies-fix.0/basic */
import{LitElement as ki,html as te}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as it}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ApiController as Ui,CoreHelperUtil as ji,OptionsController as ye,StorageUtil as Di}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Bi}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import{LitElement as bt,html as gt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as yt,state as V}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as Ct}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{ConstantsUtil as vt}from"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{ApiController as W,ConnectionController as xt,ConnectorController as Ee,CoreHelperUtil as Wt,EventsController as $t,OptionsController as Et,RouterController as Re}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Rt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-list-wallet.mjs";var T=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},$=class extends bt{constructor(){super(),this.unsubscribe=[],this.tabIdx=void 0,this.connectors=Ee.state.connectors,this.count=W.state.count,this.filteredCount=W.state.filteredWallets.length,this.isFetchingRecommendedWallets=W.state.isFetchingRecommendedWallets,this.unsubscribe.push(Ee.subscribeKey("connectors",e=>this.connectors=e),W.subscribeKey("count",e=>this.count=e),W.subscribeKey("filteredWallets",e=>this.filteredCount=e.length),W.subscribeKey("isFetchingRecommendedWallets",e=>this.isFetchingRecommendedWallets=e))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){let e=this.connectors.find(p=>p.id==="walletConnect"),{allWallets:t}=Et.state;if(!e||t==="HIDE"||t==="ONLY_MOBILE"&&!Wt.isMobile())return null;let r=W.state.featured.length,n=this.count+r,i=n<10?n:Math.floor(n/10)*10,l=this.filteredCount>0?this.filteredCount:i,s=`${l}`;this.filteredCount>0?s=`${this.filteredCount}`:l<n&&(s=`${l}+`);let c=xt.hasAnyConnection(vt.CONNECTOR_ID.WALLET_CONNECT);return gt`
      <wui-list-wallet
        name="Search Wallet"
        walletIcon="search"
        showAllWallets
        @click=${this.onAllWallets.bind(this)}
        tagLabel=${s}
        tagVariant="info"
        data-testid="all-wallets"
        tabIdx=${Ct(this.tabIdx)}
        .loading=${this.isFetchingRecommendedWallets}
        ?disabled=${c}
        size="sm"
      ></wui-list-wallet>
    `}onAllWallets(){$t.sendEvent({type:"track",event:"CLICK_ALL_WALLETS"}),Re.push("AllWallets",{redirectView:Re.state.data?.redirectView})}};T([yt()],$.prototype,"tabIdx",void 0);T([V()],$.prototype,"connectors",void 0);T([V()],$.prototype,"count",void 0);T([V()],$.prototype,"filteredCount",void 0);T([V()],$.prototype,"isFetchingRecommendedWallets",void 0);$=T([Rt("w3m-all-wallets-widget")],$);import{LitElement as Lt,html as pe}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as St,state as K}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as h}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{ConstantsUtil as Le}from"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{ApiController as H,AssetController as Se,AssetUtil as Ie,ChainController as It,ConnectionController as O,ConnectorController as A,ConnectorUtil as Tt,CoreHelperUtil as z,RouterController as d}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Ot}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import{HelpersUtil as At}from"/vendor/cdn/esm.sh/@reown/appkit-utils@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-utils.mjs";import{css as _t}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var _e=_t`
  :host {
    margin-top: ${({spacing:o})=>o[1]};
  }
  wui-separator {
    margin: ${({spacing:o})=>o[3]} calc(${({spacing:o})=>o[3]} * -1)
      ${({spacing:o})=>o[2]} calc(${({spacing:o})=>o[3]} * -1);
    width: calc(100% + ${({spacing:o})=>o[3]} * 2);
  }
`;var P=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},C=class extends Lt{constructor(){super(),this.unsubscribe=[],this.explorerWallets=H.state.explorerWallets,this.connections=O.state.connections,this.connectorImages=Se.state.connectorImages,this.loadingTelegram=!1,this.unsubscribe.push(O.subscribeKey("connections",e=>this.connections=e),Se.subscribeKey("connectorImages",e=>this.connectorImages=e),H.subscribeKey("explorerFilteredWallets",e=>{this.explorerWallets=e?.length?e:H.state.explorerWallets}),H.subscribeKey("explorerWallets",e=>{this.explorerWallets?.length||(this.explorerWallets=e)})),z.isTelegram()&&z.isIos()&&(this.loadingTelegram=!O.state.wcUri,this.unsubscribe.push(O.subscribeKey("wcUri",e=>this.loadingTelegram=!e)))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){return pe`
      <wui-flex flexDirection="column" gap="2"> ${this.connectorListTemplate()} </wui-flex>
    `}connectorListTemplate(){return Tt.connectorList().map((e,t)=>e.kind==="connector"?this.renderConnector(e,t):this.renderWallet(e,t))}getConnectorNamespaces(e){return e.subtype==="walletConnect"?[]:e.subtype==="multiChain"?e.connector.connectors?.map(t=>t.chain)||[]:[e.connector.chain]}renderConnector(e,t){let r=e.connector,n=Ie.getConnectorImage(r)||this.connectorImages[r?.imageId??""],l=(this.connections.get(r.chain)??[]).some(ce=>At.isLowerCaseMatch(ce.connectorId,r.id)),s,c;e.subtype==="walletConnect"?(s="qr code",c="accent"):e.subtype==="injected"||e.subtype==="announced"?(s=l?"connected":"installed",c=l?"info":"success"):(s=void 0,c=void 0);let p=O.hasAnyConnection(Le.CONNECTOR_ID.WALLET_CONNECT),y=e.subtype==="walletConnect"||e.subtype==="external"?p:!1;return pe`
      <w3m-list-wallet
        displayIndex=${t}
        imageSrc=${h(n)}
        .installed=${!0}
        name=${r.name??"Unknown"}
        .tagVariant=${c}
        tagLabel=${h(s)}
        data-testid=${`wallet-selector-${r.id.toLowerCase()}`}
        size="sm"
        @click=${()=>this.onClickConnector(e)}
        tabIdx=${h(this.tabIdx)}
        ?disabled=${y}
        rdnsId=${h(r.explorerWallet?.rdns||void 0)}
        walletRank=${h(r.explorerWallet?.order)}
        .namespaces=${this.getConnectorNamespaces(e)}
      >
      </w3m-list-wallet>
    `}onClickConnector(e){let t=d.state.data?.redirectView;if(e.subtype==="walletConnect"){A.setActiveConnector(e.connector),z.isMobile()?d.push("AllWallets"):d.push("ConnectingWalletConnect",{redirectView:t});return}if(e.subtype==="multiChain"){A.setActiveConnector(e.connector),d.push("ConnectingMultiChain",{redirectView:t});return}if(e.subtype==="injected"){A.setActiveConnector(e.connector),d.push("ConnectingExternal",{connector:e.connector,redirectView:t,wallet:e.connector.explorerWallet});return}if(e.subtype==="announced"){if(e.connector.id==="walletConnect"){z.isMobile()?d.push("AllWallets"):d.push("ConnectingWalletConnect",{redirectView:t});return}d.push("ConnectingExternal",{connector:e.connector,redirectView:t,wallet:e.connector.explorerWallet});return}d.push("ConnectingExternal",{connector:e.connector,redirectView:t})}renderWallet(e,t){let r=e.wallet,n=Ie.getWalletImage(r),l=O.hasAnyConnection(Le.CONNECTOR_ID.WALLET_CONNECT),s=this.loadingTelegram,c=e.subtype==="recent"?"recent":void 0,p=e.subtype==="recent"?"info":void 0;return pe`
      <w3m-list-wallet
        displayIndex=${t}
        imageSrc=${h(n)}
        name=${r.name??"Unknown"}
        @click=${()=>this.onClickWallet(e)}
        size="sm"
        data-testid=${`wallet-selector-${r.id}`}
        tabIdx=${h(this.tabIdx)}
        ?loading=${s}
        ?disabled=${l}
        rdnsId=${h(r.rdns||void 0)}
        walletRank=${h(r.order)}
        tagLabel=${h(c)}
        .tagVariant=${p}
      >
      </w3m-list-wallet>
    `}onClickWallet(e){let t=d.state.data?.redirectView,r=It.state.activeChain;if(e.subtype==="featured"){A.selectWalletConnector(e.wallet);return}if(e.subtype==="recent"){if(this.loadingTelegram)return;A.selectWalletConnector(e.wallet);return}if(e.subtype==="custom"){if(this.loadingTelegram)return;d.push("ConnectingWalletConnect",{wallet:e.wallet,redirectView:t});return}if(this.loadingTelegram)return;let n=r?A.getConnector({id:e.wallet.id,namespace:r}):void 0;n?d.push("ConnectingExternal",{connector:n,redirectView:t}):d.push("ConnectingWalletConnect",{wallet:e.wallet,redirectView:t})}};C.styles=_e;P([St({type:Number})],C.prototype,"tabIdx",void 0);P([K()],C.prototype,"explorerWallets",void 0);P([K()],C.prototype,"connections",void 0);P([K()],C.prototype,"connectorImages",void 0);P([K()],C.prototype,"loadingTelegram",void 0);C=P([Ot("w3m-connector-list")],C);import{LitElement as Si,html as b}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as tt,state as ee}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ErrorUtil as Ii}from"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{AppKitError as Ti,ChainController as v,ConnectionController as j,CoreHelperUtil as ge,EventsController as Ze,ModalController as Oi,OptionsController as x,RouterController as B,SnackController as et}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Ai}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import{CaipNetworksUtil as Pi}from"/vendor/cdn/esm.sh/@reown/appkit-utils@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-utils.mjs";import{LitElement as Pt,html as kt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as Te}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{customElement as Ut}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-tabs.mjs";var de=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},Q=class extends Pt{constructor(){super(...arguments),this.platformTabs=[],this.unsubscribe=[],this.platforms=[],this.onSelectPlatfrom=void 0}disconnectCallback(){this.unsubscribe.forEach(e=>e())}render(){let e=this.generateTabs();return kt`
      <wui-flex justifyContent="center" .padding=${["0","0","4","0"]}>
        <wui-tabs .tabs=${e} .onTabChange=${this.onTabChange.bind(this)}></wui-tabs>
      </wui-flex>
    `}generateTabs(){let e=this.platforms.map(t=>t==="browser"?{label:"Browser",icon:"extension",platform:"browser"}:t==="mobile"?{label:"Mobile",icon:"mobile",platform:"mobile"}:t==="qrcode"?{label:"Mobile",icon:"mobile",platform:"qrcode"}:t==="web"?{label:"Webapp",icon:"browser",platform:"web"}:t==="desktop"?{label:"Desktop",icon:"desktop",platform:"desktop"}:{label:"Browser",icon:"extension",platform:"unsupported"});return this.platformTabs=e.map(({platform:t})=>t),e}onTabChange(e){let t=this.platformTabs[e];t&&this.onSelectPlatfrom?.(t)}};de([Te({type:Array})],Q.prototype,"platforms",void 0);de([Te()],Q.prototype,"onSelectPlatfrom",void 0);Q=de([Ut("w3m-connecting-header")],Q);import{ErrorUtil as Kt}from"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{AppKitError as Qt,ConnectionController as Gt,ConnectorController as Jt,EventsController as me,ModalController as Xt,RouterController as Yt}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Zt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import{LitElement as Vt,html as X}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as Be,state as w}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as ke}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{AssetUtil as Ue,ConnectionController as E,CoreHelperUtil as Y,RouterController as je,SnackController as De,ThemeController as Ht}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-button.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon-box.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-link.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-loading-thumbnail.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-wallet-image.mjs";import{LitElement as Dt,html as G}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as Bt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{CoreHelperUtil as k,RouterController as Nt}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{UiHelperUtil as qt,customElement as Mt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-cta-button.mjs";import{css as jt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Oe=jt`
  :host {
    display: block;
    padding: 0 ${({spacing:o})=>o[5]} ${({spacing:o})=>o[5]};
  }
`;var Ae=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},J=class extends Dt{constructor(){super(...arguments),this.wallet=void 0}render(){if(!this.wallet)return this.style.display="none",null;let{name:e,app_store:t,play_store:r,chrome_store:n,homepage:i}=this.wallet,l=k.isMobile(),s=k.isIos(),c=k.isAndroid(),p=[t,r,i,n].filter(Boolean).length>1,y=qt.getTruncateString({string:e,charsStart:12,charsEnd:0,truncate:"end"});return p&&!l?G`
        <wui-cta-button
          label=${`Don't have ${y}?`}
          buttonLabel="Get"
          @click=${()=>Nt.push("Downloads",{wallet:this.wallet})}
        ></wui-cta-button>
      `:!p&&i?G`
        <wui-cta-button
          label=${`Don't have ${y}?`}
          buttonLabel="Get"
          @click=${this.onHomePage.bind(this)}
        ></wui-cta-button>
      `:t&&s?G`
        <wui-cta-button
          label=${`Don't have ${y}?`}
          buttonLabel="Get"
          @click=${this.onAppStore.bind(this)}
        ></wui-cta-button>
      `:r&&c?G`
        <wui-cta-button
          label=${`Don't have ${y}?`}
          buttonLabel="Get"
          @click=${this.onPlayStore.bind(this)}
        ></wui-cta-button>
      `:(this.style.display="none",null)}onAppStore(){this.wallet?.app_store&&k.openHref(this.wallet.app_store,"_blank")}onPlayStore(){this.wallet?.play_store&&k.openHref(this.wallet.play_store,"_blank")}onHomePage(){this.wallet?.homepage&&k.openHref(this.wallet.homepage,"_blank")}};J.styles=[Oe];Ae([Bt({type:Object})],J.prototype,"wallet",void 0);J=Ae([Mt("w3m-mobile-download-links")],J);import{css as Ft}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Pe=Ft`
  @keyframes shake {
    0% {
      transform: translateX(0);
    }
    25% {
      transform: translateX(3px);
    }
    50% {
      transform: translateX(-3px);
    }
    75% {
      transform: translateX(3px);
    }
    100% {
      transform: translateX(0);
    }
  }

  wui-flex:first-child:not(:only-child) {
    position: relative;
  }

  wui-wallet-image {
    width: 56px;
    height: 56px;
  }

  wui-loading-thumbnail {
    position: absolute;
  }

  wui-icon-box {
    position: absolute;
    right: calc(${({spacing:o})=>o[1]} * -1);
    bottom: calc(${({spacing:o})=>o[1]} * -1);
    opacity: 0;
    transform: scale(0.5);
    transition-property: opacity, transform;
    transition-duration: ${({durations:o})=>o.lg};
    transition-timing-function: ${({easings:o})=>o["ease-out-power-2"]};
    will-change: opacity, transform;
  }

  wui-text[align='center'] {
    width: 100%;
    padding: 0px ${({spacing:o})=>o[4]};
  }

  [data-error='true'] wui-icon-box {
    opacity: 1;
    transform: scale(1);
  }

  [data-error='true'] > wui-flex:first-child {
    animation: shake 250ms ${({easings:o})=>o["ease-out-power-2"]} both;
  }

  [data-retry='false'] wui-link {
    display: none;
  }

  [data-retry='true'] wui-link {
    display: block;
    opacity: 1;
  }

  w3m-mobile-download-links {
    padding: 0px;
    width: 100%;
  }
`;var u=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},a=class extends Vt{constructor(){super(),this.wallet=je.state.data?.wallet,this.connector=je.state.data?.connector,this.timeout=void 0,this.secondaryBtnIcon="refresh",this.onConnect=void 0,this.onRender=void 0,this.onAutoConnect=void 0,this.isWalletConnect=!0,this.unsubscribe=[],this.imageSrc=Ue.getConnectorImage(this.connector)??Ue.getWalletImage(this.wallet),this.name=this.wallet?.name??this.connector?.name??"Wallet",this.isRetrying=!1,this.uri=E.state.wcUri,this.error=E.state.wcError,this.ready=!1,this.showRetry=!1,this.label=void 0,this.secondaryBtnLabel="Try again",this.secondaryLabel="Accept connection request in the wallet",this.isLoading=!1,this.isMobile=!1,this.onRetry=void 0,this.unsubscribe.push(E.subscribeKey("wcUri",e=>{this.uri=e,this.isRetrying&&this.onRetry&&(this.isRetrying=!1,this.onConnect?.())}),E.subscribeKey("wcError",e=>this.error=e)),(Y.isTelegram()||Y.isSafari())&&Y.isIos()&&E.state.wcUri&&this.onConnect?.()}firstUpdated(){this.onAutoConnect?.(),this.showRetry=!this.onAutoConnect}disconnectedCallback(){this.unsubscribe.forEach(e=>e()),E.setWcError(!1),clearTimeout(this.timeout)}render(){this.onRender?.(),this.onShowRetry();let e=this.error?"Connection can be declined if a previous request is still active":this.secondaryLabel,t="";return this.label?t=this.label:(t=`Continue in ${this.name}`,this.error&&(t="Connection declined")),X`
      <wui-flex
        data-error=${ke(this.error)}
        data-retry=${this.showRetry}
        flexDirection="column"
        alignItems="center"
        .padding=${["10","5","5","5"]}
        gap="6"
      >
        <wui-flex gap="2" justifyContent="center" alignItems="center">
          <wui-wallet-image size="lg" imageSrc=${ke(this.imageSrc)}></wui-wallet-image>

          ${this.error?null:this.loaderTemplate()}

          <wui-icon-box
            color="error"
            icon="close"
            size="sm"
            border
            borderColor="wui-color-bg-125"
          ></wui-icon-box>
        </wui-flex>

        <wui-flex flexDirection="column" alignItems="center" gap="6"> <wui-flex
          flexDirection="column"
          alignItems="center"
          gap="2"
          .padding=${["2","0","0","0"]}
        >
          <wui-text align="center" variant="lg-medium" color=${this.error?"error":"primary"}>
            ${t}
          </wui-text>
          <wui-text align="center" variant="lg-regular" color="secondary">${e}</wui-text>
        </wui-flex>

        ${this.secondaryBtnLabel?X`
                <wui-button
                  variant="neutral-secondary"
                  size="md"
                  ?disabled=${this.isRetrying||this.isLoading}
                  @click=${this.onTryAgain.bind(this)}
                  data-testid="w3m-connecting-widget-secondary-button"
                >
                  <wui-icon
                    color="inherit"
                    slot="iconLeft"
                    name=${this.secondaryBtnIcon}
                  ></wui-icon>
                  ${this.secondaryBtnLabel}
                </wui-button>
              `:null}
      </wui-flex>

      ${this.isWalletConnect?X`
              <wui-flex .padding=${["0","5","5","5"]} justifyContent="center">
                <wui-link
                  @click=${this.onCopyUri}
                  variant="secondary"
                  icon="copy"
                  data-testid="wui-link-copy"
                >
                  Copy link
                </wui-link>
              </wui-flex>
            `:null}

      <w3m-mobile-download-links .wallet=${this.wallet}></w3m-mobile-download-links></wui-flex>
      </wui-flex>
    `}onShowRetry(){this.error&&!this.showRetry&&(this.showRetry=!0,this.shadowRoot?.querySelector("wui-button")?.animate([{opacity:0},{opacity:1}],{fill:"forwards",easing:"ease"}))}onTryAgain(){E.setWcError(!1),this.onRetry?(this.isRetrying=!0,this.onRetry?.()):this.onConnect?.()}loaderTemplate(){let e=Ht.state.themeVariables["--w3m-border-radius-master"],t=e?parseInt(e.replace("px",""),10):4;return X`<wui-loading-thumbnail radius=${t*9}></wui-loading-thumbnail>`}onCopyUri(){try{this.uri&&(Y.copyToClopboard(this.uri),De.showSuccess("Link copied"))}catch{De.showError("Failed to copy")}}};a.styles=Pe;u([w()],a.prototype,"isRetrying",void 0);u([w()],a.prototype,"uri",void 0);u([w()],a.prototype,"error",void 0);u([w()],a.prototype,"ready",void 0);u([w()],a.prototype,"showRetry",void 0);u([w()],a.prototype,"label",void 0);u([w()],a.prototype,"secondaryBtnLabel",void 0);u([w()],a.prototype,"secondaryLabel",void 0);u([w()],a.prototype,"isLoading",void 0);u([Be({type:Boolean})],a.prototype,"isMobile",void 0);u([Be()],a.prototype,"onRetry",void 0);var zt=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},Ne=class extends a{constructor(){if(super(),!this.wallet)throw new Error("w3m-connecting-wc-browser: No wallet provided");this.onConnect=this.onConnectProxy.bind(this),this.onAutoConnect=this.onConnectProxy.bind(this),me.sendEvent({type:"track",event:"SELECT_WALLET",properties:{name:this.wallet.name,platform:"browser",displayIndex:this.wallet?.display_index,walletRank:this.wallet.order,view:Yt.state.view}})}async onConnectProxy(){try{this.error=!1;let{connectors:e}=Jt.state,t=e.find(r=>r.type==="ANNOUNCED"&&r.info?.rdns===this.wallet?.rdns||r.type==="INJECTED"||r.name===this.wallet?.name);if(t)await Gt.connectExternal(t,t.chain);else throw new Error("w3m-connecting-wc-browser: No connector found");Xt.close()}catch(e){e instanceof Qt&&e.originalName===Kt.PROVIDER_RPC_ERROR_NAME.USER_REJECTED_REQUEST?me.sendEvent({type:"track",event:"USER_REJECTED",properties:{message:e.message}}):me.sendEvent({type:"track",event:"CONNECT_ERROR",properties:{message:e?.message??"Unknown"}}),this.error=!0}}};Ne=zt([Zt("w3m-connecting-wc-browser")],Ne);import{ConnectionController as qe,CoreHelperUtil as Me,EventsController as ti,RouterController as ii}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as oi}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var ei=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},Fe=class extends a{constructor(){if(super(),!this.wallet)throw new Error("w3m-connecting-wc-desktop: No wallet provided");this.onConnect=this.onConnectProxy.bind(this),this.onRender=this.onRenderProxy.bind(this),ti.sendEvent({type:"track",event:"SELECT_WALLET",properties:{name:this.wallet.name,platform:"desktop",displayIndex:this.wallet?.display_index,walletRank:this.wallet.order,view:ii.state.view}})}onRenderProxy(){!this.ready&&this.uri&&(this.ready=!0,this.onConnect?.())}onConnectProxy(){if(this.wallet?.desktop_link&&this.uri)try{this.error=!1;let{desktop_link:e,name:t}=this.wallet,{redirect:r,href:n}=Me.formatNativeUrl(e,this.uri);qe.setWcLinking({name:t,href:n}),qe.setRecentWallet(this.wallet),Me.openHref(r,"_blank")}catch{this.error=!0}}};Fe=ei([oi("w3m-connecting-wc-desktop")],Fe);import{state as D}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ConnectionController as Ve,ConnectionControllerUtil as ri,ConstantsUtil as ni,EventsController as li,OptionsController as si,RouterController as ai}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as ci}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var U=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},R=class extends a{constructor(){if(super(),this.btnLabelTimeout=void 0,this.redirectDeeplink=void 0,this.redirectUniversalLink=void 0,this.target=void 0,this.preferUniversalLinks=si.state.experimental_preferUniversalLinks,this.isLoading=!0,this.onConnect=()=>{ri.onConnectMobile(this.wallet)},!this.wallet)throw new Error("w3m-connecting-wc-mobile: No wallet provided");this.secondaryBtnLabel="Open",this.secondaryLabel=ni.CONNECT_LABELS.MOBILE,this.secondaryBtnIcon="externalLink",this.onHandleURI(),this.unsubscribe.push(Ve.subscribeKey("wcUri",()=>{this.onHandleURI()})),li.sendEvent({type:"track",event:"SELECT_WALLET",properties:{name:this.wallet.name,platform:"mobile",displayIndex:this.wallet?.display_index,walletRank:this.wallet.order,view:ai.state.view}})}disconnectedCallback(){super.disconnectedCallback(),clearTimeout(this.btnLabelTimeout)}onHandleURI(){this.isLoading=!this.uri,!this.ready&&this.uri&&(this.ready=!0,this.onConnect?.())}onTryAgain(){Ve.setWcError(!1),this.onConnect?.()}};U([D()],R.prototype,"redirectDeeplink",void 0);U([D()],R.prototype,"redirectUniversalLink",void 0);U([D()],R.prototype,"target",void 0);U([D()],R.prototype,"preferUniversalLinks",void 0);U([D()],R.prototype,"isLoading",void 0);R=U([ci("w3m-connecting-wc-mobile")],R);import{html as ue}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as di}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as he}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{AssetUtil as mi,ConnectionController as ze,EventsController as ui,RouterController as hi,ThemeController as fe}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as fi}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-link.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-qr-code.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-shimmer.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-ux-by-reown.mjs";import{css as pi}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var He=pi`
  wui-shimmer {
    width: 100%;
    aspect-ratio: 1 / 1;
    border-radius: ${({borderRadius:o})=>o[4]};
  }

  wui-qr-code {
    opacity: 0;
    animation-duration: ${({durations:o})=>o.xl};
    animation-timing-function: ${({easings:o})=>o["ease-out-power-2"]};
    animation-name: fade-in;
    animation-fill-mode: forwards;
  }

  @keyframes fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
`;var Ke=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},Z=class extends a{constructor(){super(),this.basic=!1}firstUpdated(){this.basic||ui.sendEvent({type:"track",event:"SELECT_WALLET",properties:{name:this.wallet?.name??"WalletConnect",platform:"qrcode",displayIndex:this.wallet?.display_index,walletRank:this.wallet?.order,view:hi.state.view}})}disconnectedCallback(){super.disconnectedCallback(),this.unsubscribe?.forEach(e=>e())}render(){return this.onRenderProxy(),ue`
      <wui-flex
        flexDirection="column"
        alignItems="center"
        .padding=${["0","5","5","5"]}
        gap="5"
      >
        <wui-shimmer width="100%"> ${this.qrCodeTemplate()} </wui-shimmer>
        <wui-text variant="lg-medium" color="primary"> Scan this QR Code with your phone </wui-text>
        ${this.copyTemplate()}
      </wui-flex>
      <w3m-mobile-download-links .wallet=${this.wallet}></w3m-mobile-download-links>
    `}onRenderProxy(){!this.ready&&this.uri&&(this.ready=!0)}qrCodeTemplate(){if(!this.uri||!this.ready)return null;let e=this.wallet?this.wallet.name:void 0;ze.setWcLinking(void 0),ze.setRecentWallet(this.wallet);let t=fe.state.themeVariables["--apkt-qr-color"]??fe.state.themeVariables["--w3m-qr-color"];return ue` <wui-qr-code
      theme=${fe.state.themeMode}
      uri=${this.uri}
      imageSrc=${he(mi.getWalletImage(this.wallet))}
      color=${he(t)}
      alt=${he(e)}
      data-testid="wui-qr-code"
    ></wui-qr-code>`}copyTemplate(){let e=!this.uri||!this.ready;return ue`<wui-button
      .disabled=${e}
      @click=${this.onCopyUri}
      variant="neutral-secondary"
      size="sm"
      data-testid="copy-wc2-uri"
    >
      Copy link
      <wui-icon size="sm" color="inherit" name="copy" slot="iconRight"></wui-icon>
    </wui-button>`}};Z.styles=He;Ke([di({type:Boolean})],Z.prototype,"basic",void 0);Z=Ke([fi("w3m-connecting-wc-qrcode")],Z);import{LitElement as bi,html as gi}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{ifDefined as yi}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{AssetUtil as Ci,EventsController as vi,RouterController as Qe}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as xi}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-wallet-image.mjs";var wi=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},Ge=class extends bi{constructor(){if(super(),this.wallet=Qe.state.data?.wallet,!this.wallet)throw new Error("w3m-connecting-wc-unsupported: No wallet provided");vi.sendEvent({type:"track",event:"SELECT_WALLET",properties:{name:this.wallet.name,platform:"browser",displayIndex:this.wallet?.display_index,walletRank:this.wallet?.order,view:Qe.state.view}})}render(){return gi`
      <wui-flex
        flexDirection="column"
        alignItems="center"
        .padding=${["10","5","5","5"]}
        gap="5"
      >
        <wui-wallet-image
          size="lg"
          imageSrc=${yi(Ci.getWalletImage(this.wallet))}
        ></wui-wallet-image>

        <wui-text variant="md-regular" color="primary">Not Detected</wui-text>
      </wui-flex>

      <w3m-mobile-download-links .wallet=${this.wallet}></w3m-mobile-download-links>
    `}};Ge=wi([xi("w3m-connecting-wc-unsupported")],Ge);import{state as Wi}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ConnectionController as we,ConstantsUtil as $i,CoreHelperUtil as Je,EventsController as Ei,RouterController as Ri}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as _i}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Xe=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},be=class extends a{constructor(){if(super(),this.isLoading=!0,!this.wallet)throw new Error("w3m-connecting-wc-web: No wallet provided");this.onConnect=this.onConnectProxy.bind(this),this.secondaryBtnLabel="Open",this.secondaryLabel=$i.CONNECT_LABELS.MOBILE,this.secondaryBtnIcon="externalLink",this.updateLoadingState(),this.unsubscribe.push(we.subscribeKey("wcUri",()=>{this.updateLoadingState()})),Ei.sendEvent({type:"track",event:"SELECT_WALLET",properties:{name:this.wallet.name,platform:"web",displayIndex:this.wallet?.display_index,walletRank:this.wallet?.order,view:Ri.state.view}})}updateLoadingState(){this.isLoading=!this.uri}onConnectProxy(){if(this.wallet?.webapp_link&&this.uri)try{this.error=!1;let{webapp_link:e,name:t}=this.wallet,{redirect:r,href:n}=Je.formatUniversalUrl(e,this.uri);we.setWcLinking({name:t,href:n}),we.setRecentWallet(this.wallet),Je.openHref(r,"_blank")}catch{this.error=!0}}};Xe([Wi()],be.prototype,"isLoading",void 0);be=Xe([_i("w3m-connecting-wc-web")],be);import{css as Li}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Ye=Li`
  :host([data-mobile-fullscreen='true']) {
    height: 100%;
    display: flex;
    flex-direction: column;
  }

  :host([data-mobile-fullscreen='true']) wui-ux-by-reown {
    margin-top: auto;
  }
`;var _=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},g=class extends Si{constructor(){super(),this.wallet=B.state.data?.wallet,this.unsubscribe=[],this.platform=void 0,this.platforms=[],this.isSiwxEnabled=!!x.state.siwx,this.remoteFeatures=x.state.remoteFeatures,this.displayBranding=!0,this.basic=!1,this.determinePlatforms(),this.initializeConnection(),this.unsubscribe.push(x.subscribeKey("remoteFeatures",e=>this.remoteFeatures=e))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){return x.state.enableMobileFullScreen&&this.setAttribute("data-mobile-fullscreen","true"),b`
      ${this.headerTemplate()}
      <div class="platform-container">${this.platformTemplate()}</div>
      ${this.reownBrandingTemplate()}
    `}reownBrandingTemplate(){return!this.remoteFeatures?.reownBranding||!this.displayBranding?null:b`<wui-ux-by-reown></wui-ux-by-reown>`}async initializeConnection(e=!1){if(!(this.platform==="browser"||x.state.manualWCControl&&!e))try{let{wcPairingExpiry:t,status:r}=j.state,{redirectView:n}=B.state.data??{};if(e||x.state.enableEmbedded||ge.isPairingExpired(t)||r==="connecting"){let i=j.getConnections(v.state.activeChain),l=this.remoteFeatures?.multiWallet,s=i.length>0;await j.connectWalletConnect({cache:"never"}),this.isSiwxEnabled||(s&&l?(B.replace("ProfileWallets"),et.showSuccess("New Wallet Added")):n?B.replace(n):Oi.close())}}catch(t){if(t instanceof Error&&t.message.includes("An error occurred when attempting to switch chain")&&!x.state.enableNetworkSwitch&&v.state.activeChain){v.setActiveCaipNetwork(Pi.getUnsupportedNetwork(`${v.state.activeChain}:${v.state.activeCaipNetwork?.id}`)),v.showUnsupportedChainUI();return}t instanceof Ti&&t.originalName===Ii.PROVIDER_RPC_ERROR_NAME.USER_REJECTED_REQUEST?Ze.sendEvent({type:"track",event:"USER_REJECTED",properties:{message:t.message}}):Ze.sendEvent({type:"track",event:"CONNECT_ERROR",properties:{message:t?.message??"Unknown"}}),j.setWcError(!0),et.showError(t.message??"Connection error"),j.resetWcConnection(),B.goBack()}}determinePlatforms(){if(!this.wallet){this.platforms.push("qrcode"),this.platform="qrcode";return}if(this.platform)return;let{mobile_link:e,desktop_link:t,webapp_link:r,injected:n,rdns:i}=this.wallet,l=n?.map(({injected_id:wt})=>wt).filter(Boolean),s=[...i?[i]:l??[]],c=x.state.isUniversalProvider?!1:s.length,p=e,y=r,ce=j.checkInstalled(s),$e=c&&ce,ft=t&&!ge.isMobile();$e&&!v.state.noAdapters&&this.platforms.push("browser"),p&&this.platforms.push(ge.isMobile()?"mobile":"qrcode"),y&&this.platforms.push("web"),ft&&this.platforms.push("desktop"),!$e&&c&&!v.state.noAdapters&&this.platforms.push("unsupported"),this.platform=this.platforms[0]}platformTemplate(){switch(this.platform){case"browser":return b`<w3m-connecting-wc-browser></w3m-connecting-wc-browser>`;case"web":return b`<w3m-connecting-wc-web></w3m-connecting-wc-web>`;case"desktop":return b`
          <w3m-connecting-wc-desktop .onRetry=${()=>this.initializeConnection(!0)}>
          </w3m-connecting-wc-desktop>
        `;case"mobile":return b`
          <w3m-connecting-wc-mobile isMobile .onRetry=${()=>this.initializeConnection(!0)}>
          </w3m-connecting-wc-mobile>
        `;case"qrcode":return b`<w3m-connecting-wc-qrcode ?basic=${this.basic}></w3m-connecting-wc-qrcode>`;default:return b`<w3m-connecting-wc-unsupported></w3m-connecting-wc-unsupported>`}}headerTemplate(){return this.platforms.length>1?b`
      <w3m-connecting-header
        .platforms=${this.platforms}
        .onSelectPlatfrom=${this.onSelectPlatform.bind(this)}
      >
      </w3m-connecting-header>
    `:null}async onSelectPlatform(e){let t=this.shadowRoot?.querySelector("div");t&&(await t.animate([{opacity:1},{opacity:0}],{duration:200,fill:"forwards",easing:"ease"}).finished,this.platform=e,t.animate([{opacity:0},{opacity:1}],{duration:200,fill:"forwards",easing:"ease"}))}};g.styles=Ye;_([ee()],g.prototype,"platform",void 0);_([ee()],g.prototype,"platforms",void 0);_([ee()],g.prototype,"isSiwxEnabled",void 0);_([ee()],g.prototype,"remoteFeatures",void 0);_([tt({type:Boolean})],g.prototype,"displayBranding",void 0);_([tt({type:Boolean})],g.prototype,"basic",void 0);g=_([Ai("w3m-connecting-wc-view")],g);var Ce=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},ie=class extends ki{constructor(){super(),this.unsubscribe=[],this.isMobile=ji.isMobile(),this.remoteFeatures=ye.state.remoteFeatures,this.unsubscribe.push(ye.subscribeKey("remoteFeatures",e=>this.remoteFeatures=e))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){if(this.isMobile){let{featured:e,recommended:t}=Ui.state,{customWallets:r}=ye.state,n=Di.getRecentWallets(),i=e.length||t.length||r?.length||n.length;return te`<wui-flex flexDirection="column" gap="2" .margin=${["1","3","3","3"]}>
        ${i?te`<w3m-connector-list></w3m-connector-list>`:null}
        <w3m-all-wallets-widget></w3m-all-wallets-widget>
      </wui-flex>`}return te`<wui-flex flexDirection="column" .padding=${["0","0","4","0"]}>
        <w3m-connecting-wc-view ?basic=${!0} .displayBranding=${!1}></w3m-connecting-wc-view>
        <wui-flex flexDirection="column" .padding=${["0","3","0","3"]}>
          <w3m-all-wallets-widget></w3m-all-wallets-widget>
        </wui-flex>
      </wui-flex>
      ${this.reownBrandingTemplate()} `}reownBrandingTemplate(){return this.remoteFeatures?.reownBranding?te` <wui-flex flexDirection="column" .padding=${["1","0","1","0"]}>
      <wui-ux-by-reown></wui-ux-by-reown>
    </wui-flex>`:null}};Ce([it()],ie.prototype,"isMobile",void 0);Ce([it()],ie.prototype,"remoteFeatures",void 0);ie=Ce([Bi("w3m-connecting-wc-basic-view")],ie);import{LitElement as oo,html as se}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as ut}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{CoreHelperUtil as mt,RouterController as ro,SnackController as no}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as lo}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-certified-switch.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon-box.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-search-bar.mjs";import{LitElement as zi,html as xe}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as ne}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as Ki}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{ApiController as L,ConnectorController as Qi,OptionsController as Gi,WalletUtil as Ji}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Xi}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-card-select-loader.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-grid.mjs";import{LitElement as qi,html as oe}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as N,state as re}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as ve}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{AssetUtil as rt,EventsController as Mi,RouterController as Fi}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as Vi}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-shimmer.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-wallet-image.mjs";import{css as Ni}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var ot=Ni`
  button {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    cursor: pointer;
    width: 104px;
    row-gap: ${({spacing:o})=>o[2]};
    padding: ${({spacing:o})=>o[3]} ${({spacing:o})=>o[0]};
    background-color: ${({tokens:o})=>o.theme.foregroundPrimary};
    border-radius: clamp(0px, ${({borderRadius:o})=>o[4]}, 20px);
    transition:
      color ${({durations:o})=>o.lg} ${({easings:o})=>o["ease-out-power-1"]},
      background-color ${({durations:o})=>o.lg}
        ${({easings:o})=>o["ease-out-power-1"]},
      border-radius ${({durations:o})=>o.lg}
        ${({easings:o})=>o["ease-out-power-1"]};
    will-change: background-color, color, border-radius;
    outline: none;
    border: none;
  }

  button > wui-flex > wui-text {
    color: ${({tokens:o})=>o.theme.textPrimary};
    max-width: 86px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    justify-content: center;
  }

  button > wui-flex > wui-text.certified {
    max-width: 66px;
  }

  @media (hover: hover) and (pointer: fine) {
    button:hover:enabled {
      background-color: ${({tokens:o})=>o.theme.foregroundSecondary};
    }
  }

  button:disabled > wui-flex > wui-text {
    color: ${({tokens:o})=>o.core.glass010};
  }

  [data-selected='true'] {
    background-color: ${({colors:o})=>o.accent020};
  }

  @media (hover: hover) and (pointer: fine) {
    [data-selected='true']:hover:enabled {
      background-color: ${({colors:o})=>o.accent010};
    }
  }

  [data-selected='true']:active:enabled {
    background-color: ${({colors:o})=>o.accent010};
  }

  @media (max-width: 350px) {
    button {
      width: 100%;
    }
  }
`;var f=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},m=class extends qi{constructor(){super(),this.observer=new IntersectionObserver(()=>{}),this.visible=!1,this.imageSrc=void 0,this.imageLoading=!1,this.isImpressed=!1,this.explorerId="",this.walletQuery="",this.certified=!1,this.displayIndex=0,this.wallet=void 0,this.observer=new IntersectionObserver(e=>{e.forEach(t=>{t.isIntersecting?(this.visible=!0,this.fetchImageSrc(),this.sendImpressionEvent()):this.visible=!1})},{threshold:.01})}firstUpdated(){this.observer.observe(this)}disconnectedCallback(){this.observer.disconnect()}render(){let e=this.wallet?.badge_type==="certified";return oe`
      <button>
        ${this.imageTemplate()}
        <wui-flex flexDirection="row" alignItems="center" justifyContent="center" gap="1">
          <wui-text
            variant="md-regular"
            color="inherit"
            class=${ve(e?"certified":void 0)}
            >${this.wallet?.name}</wui-text
          >
          ${e?oe`<wui-icon size="sm" name="walletConnectBrown"></wui-icon>`:null}
        </wui-flex>
      </button>
    `}imageTemplate(){return!this.visible&&!this.imageSrc||this.imageLoading?this.shimmerTemplate():oe`
      <wui-wallet-image
        size="lg"
        imageSrc=${ve(this.imageSrc)}
        name=${ve(this.wallet?.name)}
        .installed=${this.wallet?.installed??!1}
        badgeSize="sm"
      >
      </wui-wallet-image>
    `}shimmerTemplate(){return oe`<wui-shimmer width="56px" height="56px"></wui-shimmer>`}async fetchImageSrc(){this.wallet&&(this.imageSrc=rt.getWalletImage(this.wallet),!this.imageSrc&&(this.imageLoading=!0,this.imageSrc=await rt.fetchWalletImage(this.wallet.image_id),this.imageLoading=!1))}sendImpressionEvent(){!this.wallet||this.isImpressed||(this.isImpressed=!0,Mi.sendWalletImpressionEvent({name:this.wallet.name,walletRank:this.wallet.order,explorerId:this.explorerId,view:Fi.state.view,query:this.walletQuery,certified:this.certified,displayIndex:this.displayIndex}))}};m.styles=ot;f([re()],m.prototype,"visible",void 0);f([re()],m.prototype,"imageSrc",void 0);f([re()],m.prototype,"imageLoading",void 0);f([re()],m.prototype,"isImpressed",void 0);f([N()],m.prototype,"explorerId",void 0);f([N()],m.prototype,"walletQuery",void 0);f([N()],m.prototype,"certified",void 0);f([N()],m.prototype,"displayIndex",void 0);f([N({type:Object})],m.prototype,"wallet",void 0);m=f([Vi("w3m-all-wallets-list-item")],m);import{css as Hi}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var nt=Hi`
  wui-grid {
    max-height: clamp(360px, 400px, 80vh);
    overflow: scroll;
    scrollbar-width: none;
    grid-auto-rows: min-content;
    grid-template-columns: repeat(auto-fill, 104px);
  }

  :host([data-mobile-fullscreen='true']) wui-grid {
    max-height: none;
  }

  @media (max-width: 350px) {
    wui-grid {
      grid-template-columns: repeat(2, 1fr);
    }
  }

  wui-grid[data-scroll='false'] {
    overflow: hidden;
  }

  wui-grid::-webkit-scrollbar {
    display: none;
  }

  w3m-all-wallets-list-item {
    opacity: 0;
    animation-duration: ${({durations:o})=>o.xl};
    animation-timing-function: ${({easings:o})=>o["ease-inout-power-2"]};
    animation-name: fade-in;
    animation-fill-mode: forwards;
  }

  @keyframes fade-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  wui-loading-spinner {
    padding-top: ${({spacing:o})=>o[4]};
    padding-bottom: ${({spacing:o})=>o[4]};
    justify-content: center;
    grid-column: 1 / span 4;
  }
`;var q=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},lt="local-paginator",S=class extends zi{constructor(){super(),this.unsubscribe=[],this.paginationObserver=void 0,this.loading=!L.state.wallets.length,this.wallets=L.state.wallets,this.mobileFullScreen=Gi.state.enableMobileFullScreen,this.unsubscribe.push(L.subscribeKey("wallets",e=>this.wallets=e))}firstUpdated(){this.initialFetch(),this.createPaginationObserver()}disconnectedCallback(){this.unsubscribe.forEach(e=>e()),this.paginationObserver?.disconnect()}render(){return this.mobileFullScreen&&this.setAttribute("data-mobile-fullscreen","true"),xe`
      <wui-grid
        data-scroll=${!this.loading}
        .padding=${["0","3","3","3"]}
        gap="2"
        justifyContent="space-between"
      >
        ${this.loading?this.shimmerTemplate(16):this.walletsTemplate()}
        ${this.paginationLoaderTemplate()}
      </wui-grid>
    `}async initialFetch(){this.loading=!0;let e=this.shadowRoot?.querySelector("wui-grid");e&&(await L.fetchWalletsByPage({page:1}),await e.animate([{opacity:1},{opacity:0}],{duration:200,fill:"forwards",easing:"ease"}).finished,this.loading=!1,e.animate([{opacity:0},{opacity:1}],{duration:200,fill:"forwards",easing:"ease"}))}shimmerTemplate(e,t){return[...Array(e)].map(()=>xe`
        <wui-card-select-loader type="wallet" id=${Ki(t)}></wui-card-select-loader>
      `)}walletsTemplate(){return Ji.getWalletConnectWallets(this.wallets).map((e,t)=>xe`
        <w3m-all-wallets-list-item
          data-testid="wallet-search-item-${e.id}"
          @click=${()=>this.onConnectWallet(e)}
          .wallet=${e}
          explorerId=${e.id}
          certified=${this.badge==="certified"}
          displayIndex=${t}
        ></w3m-all-wallets-list-item>
      `)}paginationLoaderTemplate(){let{wallets:e,recommended:t,featured:r,count:n,mobileFilteredOutWalletsLength:i}=L.state,l=window.innerWidth<352?3:4,s=e.length+t.length,p=Math.ceil(s/l)*l-s+l;return p-=e.length?r.length%l:0,n===0&&r.length>0?null:n===0||[...r,...e,...t].length<n-(i??0)?this.shimmerTemplate(p,lt):null}createPaginationObserver(){let e=this.shadowRoot?.querySelector(`#${lt}`);e&&(this.paginationObserver=new IntersectionObserver(([t])=>{if(t?.isIntersecting&&!this.loading){let{page:r,count:n,wallets:i}=L.state;i.length<n&&L.fetchWalletsByPage({page:r+1})}}),this.paginationObserver.observe(e))}onConnectWallet(e){Qi.selectWalletConnector(e)}};S.styles=nt;q([ne()],S.prototype,"loading",void 0);q([ne()],S.prototype,"wallets",void 0);q([ne()],S.prototype,"badge",void 0);q([ne()],S.prototype,"mobileFullScreen",void 0);S=q([Xi("w3m-all-wallets-list")],S);import{LitElement as Zi,html as le}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as pt,state as dt}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ApiController as at,ConnectorController as eo,OptionsController as to,WalletUtil as ct}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as io}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-grid.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon-box.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-loading-spinner.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{css as Yi}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";var st=Yi`
  wui-grid,
  wui-loading-spinner,
  wui-flex {
    height: 360px;
  }

  wui-grid {
    overflow: scroll;
    scrollbar-width: none;
    grid-auto-rows: min-content;
    grid-template-columns: repeat(auto-fill, 104px);
  }

  :host([data-mobile-fullscreen='true']) wui-grid {
    max-height: none;
    height: auto;
  }

  wui-grid[data-scroll='false'] {
    overflow: hidden;
  }

  wui-grid::-webkit-scrollbar {
    display: none;
  }

  wui-loading-spinner {
    justify-content: center;
    align-items: center;
  }

  @media (max-width: 350px) {
    wui-grid {
      grid-template-columns: repeat(2, 1fr);
    }
  }
`;var M=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},I=class extends Zi{constructor(){super(...arguments),this.prevQuery="",this.prevBadge=void 0,this.loading=!0,this.mobileFullScreen=to.state.enableMobileFullScreen,this.query=""}render(){return this.mobileFullScreen&&this.setAttribute("data-mobile-fullscreen","true"),this.onSearch(),this.loading?le`<wui-loading-spinner color="accent-primary"></wui-loading-spinner>`:this.walletsTemplate()}async onSearch(){(this.query.trim()!==this.prevQuery.trim()||this.badge!==this.prevBadge)&&(this.prevQuery=this.query,this.prevBadge=this.badge,this.loading=!0,await at.searchWallet({search:this.query,badge:this.badge}),this.loading=!1)}walletsTemplate(){let{search:e}=at.state,t=ct.markWalletsAsInstalled(e),r=ct.filterWalletsByWcSupport(t);return r.length?le`
      <wui-grid
        data-testid="wallet-list"
        .padding=${["0","3","3","3"]}
        rowGap="4"
        columngap="2"
        justifyContent="space-between"
      >
        ${r.map((n,i)=>le`
            <w3m-all-wallets-list-item
              @click=${()=>this.onConnectWallet(n)}
              .wallet=${n}
              data-testid="wallet-search-item-${n.id}"
              explorerId=${n.id}
              certified=${this.badge==="certified"}
              walletQuery=${this.query}
              displayIndex=${i}
            ></w3m-all-wallets-list-item>
          `)}
      </wui-grid>
    `:le`
        <wui-flex
          data-testid="no-wallet-found"
          justifyContent="center"
          alignItems="center"
          gap="3"
          flexDirection="column"
        >
          <wui-icon-box size="lg" color="default" icon="wallet"></wui-icon-box>
          <wui-text data-testid="no-wallet-found-text" color="secondary" variant="md-medium">
            No Wallet found
          </wui-text>
        </wui-flex>
      `}onConnectWallet(e){eo.selectWalletConnector(e)}};I.styles=st;M([dt()],I.prototype,"loading",void 0);M([dt()],I.prototype,"mobileFullScreen",void 0);M([pt()],I.prototype,"query",void 0);M([pt()],I.prototype,"badge",void 0);I=M([io("w3m-all-wallets-search")],I);var We=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},ae=class extends oo{constructor(){super(...arguments),this.search="",this.badge=void 0,this.onDebouncedSearch=mt.debounce(e=>{this.search=e})}render(){let e=this.search.length>=2;return se`
      <wui-flex .padding=${["1","3","3","3"]} gap="2" alignItems="center">
        <wui-search-bar @inputChange=${this.onInputChange.bind(this)}></wui-search-bar>
        <wui-certified-switch
          ?checked=${this.badge==="certified"}
          @certifiedSwitchChange=${this.onCertifiedSwitchChange.bind(this)}
          data-testid="wui-certified-switch"
        ></wui-certified-switch>
        ${this.qrButtonTemplate()}
      </wui-flex>
      ${e||this.badge?se`<w3m-all-wallets-search
            query=${this.search}
            .badge=${this.badge}
          ></w3m-all-wallets-search>`:se`<w3m-all-wallets-list .badge=${this.badge}></w3m-all-wallets-list>`}
    `}onInputChange(e){this.onDebouncedSearch(e.detail)}onCertifiedSwitchChange(e){e.detail?(this.badge="certified",no.showSvg("Only WalletConnect certified",{icon:"walletConnectBrown",iconColor:"accent-100"})):this.badge=void 0}qrButtonTemplate(){return mt.isMobile()?se`
        <wui-icon-box
          size="xl"
          iconSize="xl"
          color="accent-primary"
          icon="qrCode"
          border
          borderColor="wui-accent-glass-010"
          @click=${this.onWalletConnectQr.bind(this)}
        ></wui-icon-box>
      `:null}onWalletConnectQr(){ro.push("ConnectingWalletConnect")}};We([ut()],ae.prototype,"search",void 0);We([ut()],ae.prototype,"badge",void 0);ae=We([lo("w3m-all-wallets-view")],ae);import{LitElement as ao,html as F}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{CoreHelperUtil as co,EventsController as po,RouterController as mo}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as uo}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-list-item.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";var so=function(o,e,t,r){var n=arguments.length,i=n<3?e:r===null?r=Object.getOwnPropertyDescriptor(e,t):r,l;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")i=Reflect.decorate(o,e,t,r);else for(var s=o.length-1;s>=0;s--)(l=o[s])&&(i=(n<3?l(i):n>3?l(e,t,i):l(e,t))||i);return n>3&&i&&Object.defineProperty(e,t,i),i},ht=class extends ao{constructor(){super(...arguments),this.wallet=mo.state.data?.wallet}render(){if(!this.wallet)throw new Error("w3m-downloads-view");return F`
      <wui-flex gap="2" flexDirection="column" .padding=${["3","3","4","3"]}>
        ${this.chromeTemplate()} ${this.iosTemplate()} ${this.androidTemplate()}
        ${this.homepageTemplate()}
      </wui-flex>
    `}chromeTemplate(){return this.wallet?.chrome_store?F`<wui-list-item
      variant="icon"
      icon="chromeStore"
      iconVariant="square"
      @click=${this.onChromeStore.bind(this)}
      chevron
    >
      <wui-text variant="md-medium" color="primary">Chrome Extension</wui-text>
    </wui-list-item>`:null}iosTemplate(){return this.wallet?.app_store?F`<wui-list-item
      variant="icon"
      icon="appStore"
      iconVariant="square"
      @click=${this.onAppStore.bind(this)}
      chevron
    >
      <wui-text variant="md-medium" color="primary">iOS App</wui-text>
    </wui-list-item>`:null}androidTemplate(){return this.wallet?.play_store?F`<wui-list-item
      variant="icon"
      icon="playStore"
      iconVariant="square"
      @click=${this.onPlayStore.bind(this)}
      chevron
    >
      <wui-text variant="md-medium" color="primary">Android App</wui-text>
    </wui-list-item>`:null}homepageTemplate(){return this.wallet?.homepage?F`
      <wui-list-item
        variant="icon"
        icon="browser"
        iconVariant="square-blue"
        @click=${this.onHomePage.bind(this)}
        chevron
      >
        <wui-text variant="md-medium" color="primary">Website</wui-text>
      </wui-list-item>
    `:null}openStore(e){e.href&&this.wallet&&(po.sendEvent({type:"track",event:"GET_WALLET",properties:{name:this.wallet.name,walletRank:this.wallet.order,explorerId:this.wallet.id,type:e.type}}),co.openHref(e.href,"_blank"))}onChromeStore(){this.wallet?.chrome_store&&this.openStore({href:this.wallet.chrome_store,type:"chrome_store"})}onAppStore(){this.wallet?.app_store&&this.openStore({href:this.wallet.app_store,type:"app_store"})}onPlayStore(){this.wallet?.play_store&&this.openStore({href:this.wallet.play_store,type:"play_store"})}onHomePage(){this.wallet?.homepage&&this.openStore({href:this.wallet.homepage,type:"homepage"})}};ht=so([uo("w3m-downloads-view")],ht);export{ae as W3mAllWalletsView,ie as W3mConnectingWcBasicView,ht as W3mDownloadsView};
//# sourceMappingURL=basic.mjs.map