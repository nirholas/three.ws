/* esm.sh - @reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0 */
import{LitElement as Te,html as f}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as k}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as I}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{AssetUtil as X,ChainController as T,ConnectionController as Ne,ConnectorController as N,ModalController as ee,RouterController as te,SnackController as qe}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as De}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-button.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon-button.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon-link.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-image.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-list-item.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-loading-spinner.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-loading-spinner.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-network-image.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-separator.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-wallet-image.mjs";import{PayController as g}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/controllers/PayController.mjs";import{formatAmount as Oe,isPayWithWalletSupported as Ue,isTestnetAsset as Fe}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/utils/AssetUtil.mjs";import{REOWN_TEST_EXCHANGE_ID as ie}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/utils/ConstantsUtil.mjs";import{css as Ie}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var Z=Ie`
  wui-separator {
    margin: var(--apkt-spacing-3) calc(var(--apkt-spacing-3) * -1) var(--apkt-spacing-2)
      calc(var(--apkt-spacing-3) * -1);
    width: calc(100% + var(--apkt-spacing-3) * 2);
  }

  .token-display {
    padding: var(--apkt-spacing-3) var(--apkt-spacing-3);
    border-radius: var(--apkt-borderRadius-5);
    background-color: var(--apkt-tokens-theme-backgroundPrimary);
    margin-top: var(--apkt-spacing-3);
    margin-bottom: var(--apkt-spacing-3);
  }

  .token-display wui-text {
    text-transform: none;
  }

  wui-loading-spinner {
    padding: var(--apkt-spacing-2);
  }

  .left-image-container {
    position: relative;
    justify-content: center;
    align-items: center;
  }

  .token-image {
    border-radius: ${({borderRadius:t})=>t.round};
    width: 40px;
    height: 40px;
  }

  .chain-image {
    position: absolute;
    width: 20px;
    height: 20px;
    bottom: -3px;
    right: -5px;
    border-radius: ${({borderRadius:t})=>t.round};
    border: 2px solid ${({tokens:t})=>t.theme.backgroundPrimary};
  }

  .payment-methods-container {
    background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
    border-top-right-radius: ${({borderRadius:t})=>t[8]};
    border-top-left-radius: ${({borderRadius:t})=>t[8]};
  }
`;var C=function(t,e,i,s){var n=arguments.length,o=n<3?e:s===null?s=Object.getOwnPropertyDescriptor(e,i):s,r;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")o=Reflect.decorate(t,e,i,s);else for(var a=t.length-1;a>=0;a--)(r=t[a])&&(o=(n<3?r(o):n>3?r(e,i,o):r(e,i))||o);return n>3&&o&&Object.defineProperty(e,i,o),o},w=class extends Te{constructor(){super(),this.unsubscribe=[],this.amount=g.state.amount,this.namespace=void 0,this.paymentAsset=g.state.paymentAsset,this.activeConnectorIds=N.state.activeConnectorIds,this.caipAddress=void 0,this.exchanges=g.state.exchanges,this.isLoading=g.state.isLoading,this.initializeNamespace(),this.unsubscribe.push(g.subscribeKey("amount",e=>this.amount=e)),this.unsubscribe.push(N.subscribeKey("activeConnectorIds",e=>this.activeConnectorIds=e)),this.unsubscribe.push(g.subscribeKey("exchanges",e=>this.exchanges=e)),this.unsubscribe.push(g.subscribeKey("isLoading",e=>this.isLoading=e)),g.fetchExchanges(),g.setSelectedExchange(void 0)}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){return f`
      <wui-flex flexDirection="column">
        ${this.paymentDetailsTemplate()} ${this.paymentMethodsTemplate()}
      </wui-flex>
    `}paymentMethodsTemplate(){return f`
      <wui-flex flexDirection="column" padding="3" gap="2" class="payment-methods-container">
        ${this.payWithWalletTemplate()} ${this.templateSeparator()}
        ${this.templateExchangeOptions()}
      </wui-flex>
    `}initializeNamespace(){let e=T.state.activeChain;this.namespace=e,this.caipAddress=T.getAccountData(e)?.caipAddress,this.unsubscribe.push(T.subscribeChainProp("accountState",i=>{this.caipAddress=i?.caipAddress},e))}paymentDetailsTemplate(){let i=T.getAllRequestedCaipNetworks().find(s=>s.caipNetworkId===this.paymentAsset.network);return f`
      <wui-flex
        alignItems="center"
        justifyContent="space-between"
        .padding=${["6","8","6","8"]}
        gap="2"
      >
        <wui-flex alignItems="center" gap="1">
          <wui-text variant="h1-regular" color="primary">
            ${Oe(this.amount||"0")}
          </wui-text>

          <wui-flex flexDirection="column">
            <wui-text variant="h6-regular" color="secondary">
              ${this.paymentAsset.metadata.symbol||"Unknown"}
            </wui-text>
            <wui-text variant="md-medium" color="secondary"
              >on ${i?.name||"Unknown"}</wui-text
            >
          </wui-flex>
        </wui-flex>

        <wui-flex class="left-image-container">
          <wui-image
            src=${I(this.paymentAsset.metadata.logoURI)}
            class="token-image"
          ></wui-image>
          <wui-image
            src=${I(X.getNetworkImage(i))}
            class="chain-image"
          ></wui-image>
        </wui-flex>
      </wui-flex>
    `}payWithWalletTemplate(){return Ue(this.paymentAsset.network)?this.caipAddress?this.connectedWalletTemplate():this.disconnectedWalletTemplate():f``}connectedWalletTemplate(){let{name:e,image:i}=this.getWalletProperties({namespace:this.namespace});return f`
      <wui-flex flexDirection="column" gap="3">
        <wui-list-item
          type="secondary"
          boxColor="foregroundSecondary"
          @click=${this.onWalletPayment}
          .boxed=${!1}
          ?chevron=${!0}
          ?fullSize=${!1}
          ?rounded=${!0}
          data-testid="wallet-payment-option"
          imageSrc=${I(i)}
          imageSize="3xl"
        >
          <wui-text variant="lg-regular" color="primary">Pay with ${e}</wui-text>
        </wui-list-item>

        <wui-list-item
          type="secondary"
          icon="power"
          iconColor="error"
          @click=${this.onDisconnect}
          data-testid="disconnect-button"
          ?chevron=${!1}
          boxColor="foregroundSecondary"
        >
          <wui-text variant="lg-regular" color="secondary">Disconnect</wui-text>
        </wui-list-item>
      </wui-flex>
    `}disconnectedWalletTemplate(){return f`<wui-list-item
      type="secondary"
      boxColor="foregroundSecondary"
      variant="icon"
      iconColor="default"
      iconVariant="overlay"
      icon="wallet"
      @click=${this.onWalletPayment}
      ?chevron=${!0}
      data-testid="wallet-payment-option"
    >
      <wui-text variant="lg-regular" color="primary">Pay with wallet</wui-text>
    </wui-list-item>`}templateExchangeOptions(){if(this.isLoading)return f`<wui-flex justifyContent="center" alignItems="center">
        <wui-loading-spinner size="md"></wui-loading-spinner>
      </wui-flex>`;let e=this.exchanges.filter(i=>Fe(this.paymentAsset)?i.id===ie:i.id!==ie);return e.length===0?f`<wui-flex justifyContent="center" alignItems="center">
        <wui-text variant="md-medium" color="primary">No exchanges available</wui-text>
      </wui-flex>`:e.map(i=>f`
        <wui-list-item
          type="secondary"
          boxColor="foregroundSecondary"
          @click=${()=>this.onExchangePayment(i)}
          data-testid="exchange-option-${i.id}"
          ?chevron=${!0}
          imageSrc=${I(i.imageUrl)}
        >
          <wui-text flexGrow="1" variant="lg-regular" color="primary">
            Pay with ${i.name}
          </wui-text>
        </wui-list-item>
      `)}templateSeparator(){return f`<wui-separator text="or" bgColor="secondary"></wui-separator>`}async onWalletPayment(){if(!this.namespace)throw new Error("Namespace not found");this.caipAddress?te.push("PayQuote"):(await N.connect(),await ee.open({view:"PayQuote"}))}onExchangePayment(e){g.setSelectedExchange(e),te.push("PayQuote")}async onDisconnect(){try{await Ne.disconnect(),await ee.open({view:"Pay"})}catch{console.error("Failed to disconnect"),qe.showError("Failed to disconnect")}}getWalletProperties({namespace:e}){if(!e)return{name:void 0,image:void 0};let i=this.activeConnectorIds[e];if(!i)return{name:void 0,image:void 0};let s=N.getConnector({id:i,namespace:e});if(!s)return{name:void 0,image:void 0};let n=X.getConnectorImage(s);return{name:s.name,image:n}}};w.styles=Z;C([k()],w.prototype,"amount",void 0);C([k()],w.prototype,"namespace",void 0);C([k()],w.prototype,"paymentAsset",void 0);C([k()],w.prototype,"activeConnectorIds",void 0);C([k()],w.prototype,"caipAddress",void 0);C([k()],w.prototype,"exchanges",void 0);C([k()],w.prototype,"isLoading",void 0);w=C([De("w3m-pay-view")],w);import{LitElement as je,html as p}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as b}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{classMap as We}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/class-map.mjs";import{ifDefined as q}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{NumberUtil as Le,ParseUtil as se}from"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{AssetUtil as Q,ChainController as P,ConnectorController as B}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{UiHelperUtil as ze,customElement as _e}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-image.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-loading-spinner.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-pulse.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-separator.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{HelpersUtil as Qe}from"/vendor/cdn/esm.sh/@reown/appkit-utils@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-utils.mjs";import{PayController as y}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/controllers/PayController.mjs";import{formatAmount as ne}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/utils/AssetUtil.mjs";var z=[{id:"received",title:"Receiving funds",icon:"dollar"},{id:"processing",title:"Swapping asset",icon:"recycleHorizontal"},{id:"sending",title:"Sending asset to the recipient address",icon:"send"}],_=["success","submitted","failure","timeout","refund"];import{css as Re}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var oe=Re`
  :host {
    display: block;
    height: 100%;
    width: 100%;
  }

  wui-image {
    border-radius: ${({borderRadius:t})=>t.round};
  }

  .token-badge-container {
    position: absolute;
    bottom: 6px;
    left: 50%;
    transform: translateX(-50%);
    border-radius: ${({borderRadius:t})=>t[4]};
    z-index: 3;
    min-width: 105px;
  }

  .token-badge-container.loading {
    background-color: ${({tokens:t})=>t.theme.backgroundPrimary};
    border: 3px solid ${({tokens:t})=>t.theme.backgroundPrimary};
  }

  .token-badge-container.success {
    background-color: ${({tokens:t})=>t.theme.backgroundPrimary};
    border: 3px solid ${({tokens:t})=>t.theme.backgroundPrimary};
  }

  .token-image-container {
    position: relative;
  }

  .token-image {
    border-radius: ${({borderRadius:t})=>t.round};
    width: 64px;
    height: 64px;
  }

  .token-image.success {
    background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
  }

  .token-image.error {
    background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
  }

  .token-image.loading {
    background: ${({colors:t})=>t.accent010};
  }

  .token-image wui-icon {
    width: 32px;
    height: 32px;
  }

  .token-badge {
    background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
    border: 1px solid ${({tokens:t})=>t.theme.foregroundSecondary};
    border-radius: ${({borderRadius:t})=>t[4]};
  }

  .token-badge wui-text {
    white-space: nowrap;
  }

  .payment-lifecycle-container {
    background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
    border-top-right-radius: ${({borderRadius:t})=>t[6]};
    border-top-left-radius: ${({borderRadius:t})=>t[6]};
  }

  .payment-step-badge {
    padding: ${({spacing:t})=>t[1]} ${({spacing:t})=>t[2]};
    border-radius: ${({borderRadius:t})=>t[1]};
  }

  .payment-step-badge.loading {
    background-color: ${({tokens:t})=>t.theme.foregroundSecondary};
  }

  .payment-step-badge.error {
    background-color: ${({tokens:t})=>t.core.backgroundError};
  }

  .payment-step-badge.success {
    background-color: ${({tokens:t})=>t.core.backgroundSuccess};
  }

  .step-icon-container {
    position: relative;
    height: 40px;
    width: 40px;
    border-radius: ${({borderRadius:t})=>t.round};
    background-color: ${({tokens:t})=>t.theme.foregroundSecondary};
  }

  .step-icon-box {
    position: absolute;
    right: -4px;
    bottom: -1px;
    padding: 2px;
    border-radius: ${({borderRadius:t})=>t.round};
    border: 2px solid ${({tokens:t})=>t.theme.backgroundPrimary};
    background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
  }

  .step-icon-box.success {
    background-color: ${({tokens:t})=>t.core.backgroundSuccess};
  }
`;var x=function(t,e,i,s){var n=arguments.length,o=n<3?e:s===null?s=Object.getOwnPropertyDescriptor(e,i):s,r;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")o=Reflect.decorate(t,e,i,s);else for(var a=t.length-1;a>=0;a--)(r=t[a])&&(o=(n<3?r(o):n>3?r(e,i,o):r(e,i))||o);return n>3&&o&&Object.defineProperty(e,i,o),o},Be={received:["pending","success","submitted"],processing:["success","submitted"],sending:["success","submitted"]},Ke=3e3,h=class extends je{constructor(){super(),this.unsubscribe=[],this.pollingInterval=null,this.paymentAsset=y.state.paymentAsset,this.quoteStatus=y.state.quoteStatus,this.quote=y.state.quote,this.amount=y.state.amount,this.namespace=void 0,this.caipAddress=void 0,this.profileName=null,this.activeConnectorIds=B.state.activeConnectorIds,this.selectedExchange=y.state.selectedExchange,this.initializeNamespace(),this.unsubscribe.push(y.subscribeKey("quoteStatus",e=>this.quoteStatus=e),y.subscribeKey("quote",e=>this.quote=e),B.subscribeKey("activeConnectorIds",e=>this.activeConnectorIds=e),y.subscribeKey("selectedExchange",e=>this.selectedExchange=e))}connectedCallback(){super.connectedCallback(),this.startPolling()}disconnectedCallback(){super.disconnectedCallback(),this.stopPolling(),this.unsubscribe.forEach(e=>e())}render(){return p`
      <wui-flex flexDirection="column" .padding=${["3","0","0","0"]} gap="2">
        ${this.tokenTemplate()} ${this.paymentTemplate()} ${this.paymentLifecycleTemplate()}
      </wui-flex>
    `}tokenTemplate(){let e=ne(this.amount||"0"),i=this.paymentAsset.metadata.symbol??"Unknown",n=P.getAllRequestedCaipNetworks().find(a=>a.caipNetworkId===this.paymentAsset.network),o=this.quoteStatus==="failure"||this.quoteStatus==="timeout"||this.quoteStatus==="refund";return this.quoteStatus==="success"||this.quoteStatus==="submitted"?p`<wui-flex alignItems="center" justifyContent="center">
        <wui-flex justifyContent="center" alignItems="center" class="token-image success">
          <wui-icon name="checkmark" color="success" size="inherit"></wui-icon>
        </wui-flex>
      </wui-flex>`:o?p`<wui-flex alignItems="center" justifyContent="center">
        <wui-flex justifyContent="center" alignItems="center" class="token-image error">
          <wui-icon name="close" color="error" size="inherit"></wui-icon>
        </wui-flex>
      </wui-flex>`:p`
      <wui-flex alignItems="center" justifyContent="center">
        <wui-flex class="token-image-container">
          <wui-pulse size="125px" rings="3" duration="4" opacity="0.5" variant="accent-primary">
            <wui-flex justifyContent="center" alignItems="center" class="token-image loading">
              <wui-icon name="paperPlaneTitle" color="accent-primary" size="inherit"></wui-icon>
            </wui-flex>
          </wui-pulse>

          <wui-flex
            justifyContent="center"
            alignItems="center"
            class="token-badge-container loading"
          >
            <wui-flex
              alignItems="center"
              justifyContent="center"
              gap="01"
              padding="1"
              class="token-badge"
            >
              <wui-image
                src=${q(Q.getNetworkImage(n))}
                class="chain-image"
                size="mdl"
              ></wui-image>

              <wui-text variant="lg-regular" color="primary">${e} ${i}</wui-text>
            </wui-flex>
          </wui-flex>
        </wui-flex>
      </wui-flex>
    `}paymentTemplate(){return p`
      <wui-flex flexDirection="column" gap="2" .padding=${["0","6","0","6"]}>
        ${this.renderPayment()}
        <wui-separator></wui-separator>
        ${this.renderWallet()}
      </wui-flex>
    `}paymentLifecycleTemplate(){let e=this.getStepsWithStatus();return p`
      <wui-flex flexDirection="column" padding="4" gap="2" class="payment-lifecycle-container">
        <wui-flex alignItems="center" justifyContent="space-between">
          <wui-text variant="md-regular" color="secondary">PAYMENT CYCLE</wui-text>

          ${this.renderPaymentCycleBadge()}
        </wui-flex>

        <wui-flex flexDirection="column" gap="5" .padding=${["2","0","2","0"]}>
          ${e.map(i=>this.renderStep(i))}
        </wui-flex>
      </wui-flex>
    `}renderPaymentCycleBadge(){let e=this.quoteStatus==="failure"||this.quoteStatus==="timeout"||this.quoteStatus==="refund",i=this.quoteStatus==="success"||this.quoteStatus==="submitted";if(e)return p`
        <wui-flex
          justifyContent="center"
          alignItems="center"
          class="payment-step-badge error"
          gap="1"
        >
          <wui-icon name="close" color="error" size="xs"></wui-icon>
          <wui-text variant="sm-regular" color="error">Failed</wui-text>
        </wui-flex>
      `;if(i)return p`
        <wui-flex
          justifyContent="center"
          alignItems="center"
          class="payment-step-badge success"
          gap="1"
        >
          <wui-icon name="checkmark" color="success" size="xs"></wui-icon>
          <wui-text variant="sm-regular" color="success">Completed</wui-text>
        </wui-flex>
      `;let s=this.quote?.timeInSeconds??0;return p`
      <wui-flex alignItems="center" justifyContent="space-between" gap="3">
        <wui-flex
          justifyContent="center"
          alignItems="center"
          class="payment-step-badge loading"
          gap="1"
        >
          <wui-icon name="clock" color="default" size="xs"></wui-icon>
          <wui-text variant="sm-regular" color="primary">Est. ${s} sec</wui-text>
        </wui-flex>

        <wui-icon name="chevronBottom" color="default" size="xxs"></wui-icon>
      </wui-flex>
    `}renderPayment(){let i=P.getAllRequestedCaipNetworks().find(r=>{let a=this.quote?.origin.currency.network;if(!a)return!1;let{chainId:L}=se.parseCaipNetworkId(a);return Qe.isLowerCaseMatch(r.id.toString(),L.toString())}),s=Le.formatNumber(this.quote?.origin.amount||"0",{decimals:this.quote?.origin.currency.metadata.decimals??0}).toString(),n=ne(s),o=this.quote?.origin.currency.metadata.symbol??"Unknown";return p`
      <wui-flex
        alignItems="flex-start"
        justifyContent="space-between"
        .padding=${["3","0","3","0"]}
      >
        <wui-text variant="lg-regular" color="secondary">Payment Method</wui-text>

        <wui-flex flexDirection="column" alignItems="flex-end" gap="1">
          <wui-flex alignItems="center" gap="01">
            <wui-text variant="lg-regular" color="primary">${n}</wui-text>
            <wui-text variant="lg-regular" color="secondary">${o}</wui-text>
          </wui-flex>

          <wui-flex alignItems="center" gap="1">
            <wui-text variant="md-regular" color="secondary">on</wui-text>
            <wui-image
              src=${q(Q.getNetworkImage(i))}
              size="xs"
            ></wui-image>
            <wui-text variant="md-regular" color="secondary">${i?.name}</wui-text>
          </wui-flex>
        </wui-flex>
      </wui-flex>
    `}renderWallet(){return p`
      <wui-flex
        alignItems="flex-start"
        justifyContent="space-between"
        .padding=${["3","0","3","0"]}
      >
        <wui-text variant="lg-regular" color="secondary">Wallet</wui-text>

        ${this.renderWalletText()}
      </wui-flex>
    `}renderWalletText(){let{image:e}=this.getWalletProperties({namespace:this.namespace}),{address:i}=this.caipAddress?se.parseCaipAddress(this.caipAddress):{},s=this.selectedExchange?.name;return this.selectedExchange?p`
        <wui-flex alignItems="center" justifyContent="flex-end" gap="1">
          <wui-text variant="lg-regular" color="primary">${s}</wui-text>
          <wui-image src=${q(this.selectedExchange.imageUrl)} size="mdl"></wui-image>
        </wui-flex>
      `:p`
      <wui-flex alignItems="center" justifyContent="flex-end" gap="1">
        <wui-text variant="lg-regular" color="primary">
          ${ze.getTruncateString({string:this.profileName||i||s||"",charsStart:this.profileName?16:4,charsEnd:this.profileName?0:6,truncate:this.profileName?"end":"middle"})}
        </wui-text>

        <wui-image src=${q(e)} size="mdl"></wui-image>
      </wui-flex>
    `}getStepsWithStatus(){return this.quoteStatus==="failure"||this.quoteStatus==="timeout"||this.quoteStatus==="refund"?z.map(i=>({...i,status:"failed"})):z.map(i=>{let n=(Be[i.id]??[]).includes(this.quoteStatus)?"completed":"pending";return{...i,status:n}})}renderStep({title:e,icon:i,status:s}){return p`
      <wui-flex alignItems="center" gap="3">
        <wui-flex justifyContent="center" alignItems="center" class="step-icon-container">
          <wui-icon name=${i} color="default" size="mdl"></wui-icon>

          <wui-flex alignItems="center" justifyContent="center" class=${We({"step-icon-box":!0,success:s==="completed"})}>
            ${this.renderStatusIndicator(s)}
          </wui-flex>
        </wui-flex>

        <wui-text variant="md-regular" color="primary">${e}</wui-text>
      </wui-flex>
    `}renderStatusIndicator(e){return e==="completed"?p`<wui-icon size="sm" color="success" name="checkmark"></wui-icon>`:e==="failed"?p`<wui-icon size="sm" color="error" name="close"></wui-icon>`:e==="pending"?p`<wui-loading-spinner color="accent-primary" size="sm"></wui-loading-spinner>`:null}startPolling(){this.pollingInterval||(this.fetchQuoteStatus(),this.pollingInterval=setInterval(()=>{this.fetchQuoteStatus()},Ke))}stopPolling(){this.pollingInterval&&(clearInterval(this.pollingInterval),this.pollingInterval=null)}async fetchQuoteStatus(){let e=y.state.requestId;if(!e||_.includes(this.quoteStatus))this.stopPolling();else try{await y.fetchQuoteStatus({requestId:e}),_.includes(this.quoteStatus)&&this.stopPolling()}catch{this.stopPolling()}}initializeNamespace(){let e=P.state.activeChain;this.namespace=e,this.caipAddress=P.getAccountData(e)?.caipAddress,this.profileName=P.getAccountData(e)?.profileName??null,this.unsubscribe.push(P.subscribeChainProp("accountState",i=>{this.caipAddress=i?.caipAddress,this.profileName=i?.profileName??null},e))}getWalletProperties({namespace:e}){if(!e)return{name:void 0,image:void 0};let i=this.activeConnectorIds[e];if(!i)return{name:void 0,image:void 0};let s=B.getConnector({id:i,namespace:e});if(!s)return{name:void 0,image:void 0};let n=Q.getConnectorImage(s);return{name:s.name,image:n}}};h.styles=oe;x([b()],h.prototype,"paymentAsset",void 0);x([b()],h.prototype,"quoteStatus",void 0);x([b()],h.prototype,"quote",void 0);x([b()],h.prototype,"amount",void 0);x([b()],h.prototype,"namespace",void 0);x([b()],h.prototype,"caipAddress",void 0);x([b()],h.prototype,"profileName",void 0);x([b()],h.prototype,"activeConnectorIds",void 0);x([b()],h.prototype,"selectedExchange",void 0);h=x([_e("w3m-pay-loading-view")],h);import{LitElement as vt,html as u}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as d}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{classMap as Ct}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/class-map.mjs";import{ifDefined as v}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{NumberUtil as S,ParseUtil as $}from"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{AssetUtil as kt,ChainController as E,ConnectorController as R,CoreHelperUtil as ve,ModalController as Ce,RouterController as Y,SnackController as ke}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as St}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-wallet-switch.mjs";import{HelpersUtil as j}from"/vendor/cdn/esm.sh/@reown/appkit-utils@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-utils.mjs";import{PayController as c}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/controllers/PayController.mjs";import{LitElement as Ve,html as Ye}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{customElement as Ge}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-shimmer.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{css as Me}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";var re=Me`
  :host {
    display: block;
  }
`;var He=function(t,e,i,s){var n=arguments.length,o=n<3?e:s===null?s=Object.getOwnPropertyDescriptor(e,i):s,r;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")o=Reflect.decorate(t,e,i,s);else for(var a=t.length-1;a>=0;a--)(r=t[a])&&(o=(n<3?r(o):n>3?r(e,i,o):r(e,i))||o);return n>3&&o&&Object.defineProperty(e,i,o),o},K=class extends Ve{render(){return Ye`
      <wui-flex flexDirection="column" gap="4">
        <wui-flex alignItems="center" justifyContent="space-between">
          <wui-text variant="md-regular" color="secondary">Pay</wui-text>
          <wui-shimmer width="60px" height="16px" borderRadius="4xs" variant="light"></wui-shimmer>
        </wui-flex>

        <wui-flex alignItems="center" justifyContent="space-between">
          <wui-text variant="md-regular" color="secondary">Network Fee</wui-text>

          <wui-flex flexDirection="column" alignItems="flex-end" gap="2">
            <wui-shimmer
              width="75px"
              height="16px"
              borderRadius="4xs"
              variant="light"
            ></wui-shimmer>

            <wui-flex alignItems="center" gap="01">
              <wui-shimmer width="14px" height="14px" rounded variant="light"></wui-shimmer>
              <wui-shimmer
                width="49px"
                height="14px"
                borderRadius="4xs"
                variant="light"
              ></wui-shimmer>
            </wui-flex>
          </wui-flex>
        </wui-flex>

        <wui-flex alignItems="center" justifyContent="space-between">
          <wui-text variant="md-regular" color="secondary">Service Fee</wui-text>
          <wui-shimmer width="75px" height="16px" borderRadius="4xs" variant="light"></wui-shimmer>
        </wui-flex>
      </wui-flex>
    `}};K.styles=[re];K=He([Ge("w3m-pay-fees-skeleton")],K);import{LitElement as Ze,html as M}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{state as Xe}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as et}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{NumberUtil as ce}from"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{AssetUtil as tt,ChainController as it}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{customElement as ot}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-image.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{HelpersUtil as st}from"/vendor/cdn/esm.sh/@reown/appkit-utils@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-utils.mjs";import{PayController as le}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/controllers/PayController.mjs";import{css as Je}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var ae=Je`
  :host {
    display: block;
  }

  wui-image {
    border-radius: ${({borderRadius:t})=>t.round};
  }
`;var ue=function(t,e,i,s){var n=arguments.length,o=n<3?e:s===null?s=Object.getOwnPropertyDescriptor(e,i):s,r;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")o=Reflect.decorate(t,e,i,s);else for(var a=t.length-1;a>=0;a--)(r=t[a])&&(o=(n<3?r(o):n>3?r(e,i,o):r(e,i))||o);return n>3&&o&&Object.defineProperty(e,i,o),o},D=class extends Ze{constructor(){super(),this.unsubscribe=[],this.quote=le.state.quote,this.unsubscribe.push(le.subscribeKey("quote",e=>this.quote=e))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){let e=ce.formatNumber(this.quote?.origin.amount||"0",{decimals:this.quote?.origin.currency.metadata.decimals??0,round:6}).toString();return M`
      <wui-flex flexDirection="column" gap="4">
        <wui-flex alignItems="center" justifyContent="space-between">
          <wui-text variant="md-regular" color="secondary">Pay</wui-text>
          <wui-text variant="md-regular" color="primary">
            ${e} ${this.quote?.origin.currency.metadata.symbol||"Unknown"}
          </wui-text>
        </wui-flex>

        ${this.quote&&this.quote.fees.length>0?this.quote.fees.map(i=>this.renderFee(i)):null}
      </wui-flex>
    `}renderFee(e){let i=e.id==="network",s=ce.formatNumber(e.amount||"0",{decimals:e.currency.metadata.decimals??0,round:6}).toString();if(i){let o=it.getAllRequestedCaipNetworks().find(r=>st.isLowerCaseMatch(r.caipNetworkId,e.currency.network));return M`
        <wui-flex alignItems="center" justifyContent="space-between">
          <wui-text variant="md-regular" color="secondary">${e.label}</wui-text>

          <wui-flex flexDirection="column" alignItems="flex-end" gap="2">
            <wui-text variant="md-regular" color="primary">
              ${s} ${e.currency.metadata.symbol||"Unknown"}
            </wui-text>

            <wui-flex alignItems="center" gap="01">
              <wui-image
                src=${et(tt.getNetworkImage(o))}
                size="xs"
              ></wui-image>
              <wui-text variant="sm-regular" color="secondary">
                ${o?.name||"Unknown"}
              </wui-text>
            </wui-flex>
          </wui-flex>
        </wui-flex>
      `}return M`
      <wui-flex alignItems="center" justifyContent="space-between">
        <wui-text variant="md-regular" color="secondary">${e.label}</wui-text>
        <wui-text variant="md-regular" color="primary">
          ${s} ${e.currency.metadata.symbol||"Unknown"}
        </wui-text>
      </wui-flex>
    `}};D.styles=[ae];ue([Xe()],D.prototype,"quote",void 0);D=ue([ot("w3m-pay-fees")],D);import{LitElement as rt,html as pe}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as at}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{customElement as ct}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-button.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-icon.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{PayController as de}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/controllers/PayController.mjs";import{css as nt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var me=nt`
  :host {
    display: block;
    width: 100%;
  }

  .disabled-container {
    padding: ${({spacing:t})=>t[2]};
    min-height: 168px;
  }

  wui-icon {
    width: ${({spacing:t})=>t[8]};
    height: ${({spacing:t})=>t[8]};
  }

  wui-flex > wui-text {
    max-width: 273px;
  }
`;var he=function(t,e,i,s){var n=arguments.length,o=n<3?e:s===null?s=Object.getOwnPropertyDescriptor(e,i):s,r;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")o=Reflect.decorate(t,e,i,s);else for(var a=t.length-1;a>=0;a--)(r=t[a])&&(o=(n<3?r(o):n>3?r(e,i,o):r(e,i))||o);return n>3&&o&&Object.defineProperty(e,i,o),o},O=class extends rt{constructor(){super(),this.unsubscribe=[],this.selectedExchange=de.state.selectedExchange,this.unsubscribe.push(de.subscribeKey("selectedExchange",e=>this.selectedExchange=e))}disconnectedCallback(){this.unsubscribe.forEach(e=>e())}render(){let e=!!this.selectedExchange;return pe`
      <wui-flex
        flexDirection="column"
        alignItems="center"
        justifyContent="center"
        gap="3"
        class="disabled-container"
      >
        <wui-icon name="coins" color="default" size="inherit"></wui-icon>

        <wui-text variant="md-regular" color="primary" align="center">
          You don't have enough funds to complete this transaction
        </wui-text>

        ${e?null:pe`<wui-button
              size="md"
              variant="neutral-secondary"
              @click=${this.dispatchConnectOtherWalletEvent.bind(this)}
              >Connect other wallet</wui-button
            >`}
      </wui-flex>
    `}dispatchConnectOtherWalletEvent(){this.dispatchEvent(new CustomEvent("connectOtherWallet",{detail:!0,bubbles:!0,composed:!0}))}};O.styles=[me];he([at({type:Array})],O.prototype,"selectedExchange",void 0);O=he([ct("w3m-pay-options-empty")],O);import{LitElement as mt,html as ge}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{customElement as pt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-shimmer.mjs";import{css as lt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var fe=lt`
  :host {
    display: block;
    width: 100%;
  }

  .pay-options-container {
    max-height: 196px;
    overflow-y: auto;
    overflow-x: hidden;
    scrollbar-width: none;
  }

  .pay-options-container::-webkit-scrollbar {
    display: none;
  }

  .pay-option-container {
    border-radius: ${({borderRadius:t})=>t[4]};
    padding: ${({spacing:t})=>t[3]};
    min-height: 60px;
  }

  .token-images-container {
    position: relative;
    justify-content: center;
    align-items: center;
  }

  .chain-image {
    position: absolute;
    bottom: -3px;
    right: -5px;
    border: 2px solid ${({tokens:t})=>t.theme.foregroundSecondary};
  }
`;var ut=function(t,e,i,s){var n=arguments.length,o=n<3?e:s===null?s=Object.getOwnPropertyDescriptor(e,i):s,r;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")o=Reflect.decorate(t,e,i,s);else for(var a=t.length-1;a>=0;a--)(r=t[a])&&(o=(n<3?r(o):n>3?r(e,i,o):r(e,i))||o);return n>3&&o&&Object.defineProperty(e,i,o),o},H=class extends mt{render(){return ge`
      <wui-flex flexDirection="column" gap="2" class="pay-options-container">
        ${this.renderOptionEntry()} ${this.renderOptionEntry()} ${this.renderOptionEntry()}
      </wui-flex>
    `}renderOptionEntry(){return ge`
      <wui-flex
        alignItems="center"
        justifyContent="space-between"
        gap="2"
        class="pay-option-container"
      >
        <wui-flex alignItems="center" gap="2">
          <wui-flex class="token-images-container">
            <wui-shimmer
              width="32px"
              height="32px"
              rounded
              variant="light"
              class="token-image"
            ></wui-shimmer>
            <wui-shimmer
              width="16px"
              height="16px"
              rounded
              variant="light"
              class="chain-image"
            ></wui-shimmer>
          </wui-flex>

          <wui-flex flexDirection="column" gap="1">
            <wui-shimmer
              width="74px"
              height="16px"
              borderRadius="4xs"
              variant="light"
            ></wui-shimmer>
            <wui-shimmer
              width="46px"
              height="14px"
              borderRadius="4xs"
              variant="light"
            ></wui-shimmer>
          </wui-flex>
        </wui-flex>
      </wui-flex>
    `}};H.styles=[fe];H=ut([pt("w3m-pay-options-skeleton")],H);import{LitElement as ht,html as U}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/lit.mjs";import{property as V}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/decorators.mjs";import{ifDefined as ye}from"/vendor/cdn/esm.sh/lit@3.3.0/es2022/directives/if-defined.mjs";import{NumberUtil as ft}from"/vendor/cdn/esm.sh/@reown/appkit-common@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-common.mjs";import{AssetUtil as gt,ChainController as wt}from"/vendor/cdn/esm.sh/@reown/appkit-controllers@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-controllers.mjs";import{MathUtil as xe,customElement as yt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-flex.mjs";import"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/wui-text.mjs";import{css as dt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var we=dt`
  :host {
    display: block;
    width: 100%;
  }

  .pay-options-container {
    max-height: 196px;
    overflow-y: auto;
    overflow-x: hidden;
    scrollbar-width: none;
    mask-image: var(--options-mask-image);
    -webkit-mask-image: var(--options-mask-image);
  }

  .pay-options-container::-webkit-scrollbar {
    display: none;
  }

  .pay-option-container {
    cursor: pointer;
    border-radius: ${({borderRadius:t})=>t[4]};
    padding: ${({spacing:t})=>t[3]};
    transition: background-color ${({durations:t})=>t.lg}
      ${({easings:t})=>t["ease-out-power-1"]};
    will-change: background-color;
  }

  .token-images-container {
    position: relative;
    justify-content: center;
    align-items: center;
  }

  .token-image {
    border-radius: ${({borderRadius:t})=>t.round};
    width: 32px;
    height: 32px;
  }

  .chain-image {
    position: absolute;
    width: 16px;
    height: 16px;
    bottom: -3px;
    right: -5px;
    border-radius: ${({borderRadius:t})=>t.round};
    border: 2px solid ${({tokens:t})=>t.theme.backgroundPrimary};
  }

  @media (hover: hover) and (pointer: fine) {
    .pay-option-container:hover {
      background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
    }
  }
`;var F=function(t,e,i,s){var n=arguments.length,o=n<3?e:s===null?s=Object.getOwnPropertyDescriptor(e,i):s,r;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")o=Reflect.decorate(t,e,i,s);else for(var a=t.length-1;a>=0;a--)(r=t[a])&&(o=(n<3?r(o):n>3?r(e,i,o):r(e,i))||o);return n>3&&o&&Object.defineProperty(e,i,o),o},xt=300,A=class extends ht{constructor(){super(),this.unsubscribe=[],this.options=[],this.selectedPaymentAsset=null}disconnectedCallback(){this.unsubscribe.forEach(i=>i()),this.resizeObserver?.disconnect(),this.shadowRoot?.querySelector(".pay-options-container")?.removeEventListener("scroll",this.handleOptionsListScroll.bind(this))}firstUpdated(){let e=this.shadowRoot?.querySelector(".pay-options-container");e&&(requestAnimationFrame(this.handleOptionsListScroll.bind(this)),e?.addEventListener("scroll",this.handleOptionsListScroll.bind(this)),this.resizeObserver=new ResizeObserver(()=>{this.handleOptionsListScroll()}),this.resizeObserver?.observe(e),this.handleOptionsListScroll())}render(){return U`
      <wui-flex flexDirection="column" gap="2" class="pay-options-container">
        ${this.options.map(e=>this.payOptionTemplate(e))}
      </wui-flex>
    `}payOptionTemplate(e){let{network:i,metadata:s,asset:n,amount:o="0"}=e,a=wt.getAllRequestedCaipNetworks().find(Ee=>Ee.caipNetworkId===i),L=`${i}:${n}`,$e=`${this.selectedPaymentAsset?.network}:${this.selectedPaymentAsset?.asset}`,Pe=L===$e,J=ft.bigNumber(o,{safe:!0}),Ae=J.gt(0);return U`
      <wui-flex
        alignItems="center"
        justifyContent="space-between"
        gap="2"
        @click=${()=>this.onSelect?.(e)}
        class="pay-option-container"
      >
        <wui-flex alignItems="center" gap="2">
          <wui-flex class="token-images-container">
            <wui-image
              src=${ye(s.logoURI)}
              class="token-image"
              size="3xl"
            ></wui-image>
            <wui-image
              src=${ye(gt.getNetworkImage(a))}
              class="chain-image"
              size="md"
            ></wui-image>
          </wui-flex>

          <wui-flex flexDirection="column" gap="1">
            <wui-text variant="lg-regular" color="primary">${s.symbol}</wui-text>
            ${Ae?U`<wui-text variant="sm-regular" color="secondary">
                  ${J.round(6).toString()} ${s.symbol}
                </wui-text>`:null}
          </wui-flex>
        </wui-flex>

        ${Pe?U`<wui-icon name="checkmark" size="md" color="success"></wui-icon>`:null}
      </wui-flex>
    `}handleOptionsListScroll(){let e=this.shadowRoot?.querySelector(".pay-options-container");if(!e)return;e.scrollHeight>xt?(e.style.setProperty("--options-mask-image",`linear-gradient(
          to bottom,
          rgba(0, 0, 0, calc(1 - var(--options-scroll--top-opacity))) 0px,
          rgba(200, 200, 200, calc(1 - var(--options-scroll--top-opacity))) 1px,
          black 50px,
          black calc(100% - 50px),
          rgba(155, 155, 155, calc(1 - var(--options-scroll--bottom-opacity))) calc(100% - 1px),
          rgba(0, 0, 0, calc(1 - var(--options-scroll--bottom-opacity))) 100%
        )`),e.style.setProperty("--options-scroll--top-opacity",xe.interpolate([0,50],[0,1],e.scrollTop).toString()),e.style.setProperty("--options-scroll--bottom-opacity",xe.interpolate([0,50],[0,1],e.scrollHeight-e.scrollTop-e.offsetHeight).toString())):(e.style.setProperty("--options-mask-image","none"),e.style.setProperty("--options-scroll--top-opacity","0"),e.style.setProperty("--options-scroll--bottom-opacity","0"))}};A.styles=[we];F([V({type:Array})],A.prototype,"options",void 0);F([V()],A.prototype,"selectedPaymentAsset",void 0);F([V()],A.prototype,"onSelect",void 0);A=F([yt("w3m-pay-options")],A);import{formatAmount as $t,formatBalanceToPaymentAsset as Pt}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/utils/AssetUtil.mjs";import{getTransactionsSteps as G,getTransferStep as Se}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/utils/PaymentUtil.mjs";import{css as bt}from"/vendor/cdn/esm.sh/@reown/appkit-ui@1.8.17-wc-circular-dependencies-fix.0/es2022/appkit-ui.mjs";var be=bt`
  .payment-methods-container {
    background-color: ${({tokens:t})=>t.theme.foregroundPrimary};
    border-top-right-radius: ${({borderRadius:t})=>t[5]};
    border-top-left-radius: ${({borderRadius:t})=>t[5]};
  }

  .pay-options-container {
    background-color: ${({tokens:t})=>t.theme.foregroundSecondary};
    border-radius: ${({borderRadius:t})=>t[5]};
    padding: ${({spacing:t})=>t[1]};
  }

  w3m-tooltip-trigger {
    display: flex;
    align-items: center;
    justify-content: center;
    max-width: fit-content;
  }

  wui-image {
    border-radius: ${({borderRadius:t})=>t.round};
  }

  w3m-pay-options.disabled {
    opacity: 0.5;
    pointer-events: none;
  }
`;var m=function(t,e,i,s){var n=arguments.length,o=n<3?e:s===null?s=Object.getOwnPropertyDescriptor(e,i):s,r;if(typeof Reflect=="object"&&typeof Reflect.decorate=="function")o=Reflect.decorate(t,e,i,s);else for(var a=t.length-1;a>=0;a--)(r=t[a])&&(o=(n<3?r(o):n>3?r(e,i,o):r(e,i))||o);return n>3&&o&&Object.defineProperty(e,i,o),o},W={eip155:"ethereum",solana:"solana",bip122:"bitcoin",ton:"ton"},At={eip155:{icon:W.eip155,label:"EVM"},solana:{icon:W.solana,label:"Solana"},bip122:{icon:W.bip122,label:"Bitcoin"},ton:{icon:W.ton,label:"Ton"}},l=class extends vt{constructor(){super(),this.unsubscribe=[],this.profileName=null,this.paymentAsset=c.state.paymentAsset,this.namespace=void 0,this.caipAddress=void 0,this.amount=c.state.amount,this.recipient=c.state.recipient,this.activeConnectorIds=R.state.activeConnectorIds,this.selectedPaymentAsset=c.state.selectedPaymentAsset,this.selectedExchange=c.state.selectedExchange,this.isFetchingQuote=c.state.isFetchingQuote,this.quoteError=c.state.quoteError,this.quote=c.state.quote,this.isFetchingTokenBalances=c.state.isFetchingTokenBalances,this.tokenBalances=c.state.tokenBalances,this.isPaymentInProgress=c.state.isPaymentInProgress,this.exchangeUrlForQuote=c.state.exchangeUrlForQuote,this.completedTransactionsCount=0,this.unsubscribe.push(c.subscribeKey("paymentAsset",e=>this.paymentAsset=e)),this.unsubscribe.push(c.subscribeKey("tokenBalances",e=>this.onTokenBalancesChanged(e))),this.unsubscribe.push(c.subscribeKey("isFetchingTokenBalances",e=>this.isFetchingTokenBalances=e)),this.unsubscribe.push(R.subscribeKey("activeConnectorIds",e=>this.activeConnectorIds=e)),this.unsubscribe.push(c.subscribeKey("selectedPaymentAsset",e=>this.selectedPaymentAsset=e)),this.unsubscribe.push(c.subscribeKey("isFetchingQuote",e=>this.isFetchingQuote=e)),this.unsubscribe.push(c.subscribeKey("quoteError",e=>this.quoteError=e)),this.unsubscribe.push(c.subscribeKey("quote",e=>this.quote=e)),this.unsubscribe.push(c.subscribeKey("amount",e=>this.amount=e)),this.unsubscribe.push(c.subscribeKey("recipient",e=>this.recipient=e)),this.unsubscribe.push(c.subscribeKey("isPaymentInProgress",e=>this.isPaymentInProgress=e)),this.unsubscribe.push(c.subscribeKey("selectedExchange",e=>this.selectedExchange=e)),this.unsubscribe.push(c.subscribeKey("exchangeUrlForQuote",e=>this.exchangeUrlForQuote=e)),this.resetQuoteState(),this.initializeNamespace(),this.fetchTokens()}disconnectedCallback(){super.disconnectedCallback(),this.resetAssetsState(),this.unsubscribe.forEach(e=>e())}updated(e){super.updated(e),e.has("selectedPaymentAsset")&&this.fetchQuote()}render(){return u`
      <wui-flex flexDirection="column">
        ${this.profileTemplate()}

        <wui-flex
          flexDirection="column"
          gap="4"
          class="payment-methods-container"
          .padding=${["4","4","5","4"]}
        >
          ${this.paymentOptionsViewTemplate()} ${this.amountWithFeeTemplate()}

          <wui-flex
            alignItems="center"
            justifyContent="space-between"
            .padding=${["1","0","1","0"]}
          >
            <wui-separator></wui-separator>
          </wui-flex>

          ${this.paymentActionsTemplate()}
        </wui-flex>
      </wui-flex>
    `}profileTemplate(){if(this.selectedExchange){let r=S.formatNumber(this.quote?.origin.amount,{decimals:this.quote?.origin.currency.metadata.decimals??0}).toString();return u`
        <wui-flex
          .padding=${["4","3","4","3"]}
          alignItems="center"
          justifyContent="space-between"
          gap="2"
        >
          <wui-text variant="lg-regular" color="secondary">Paying with</wui-text>

          ${this.quote?u`<wui-text variant="lg-regular" color="primary">
                ${S.bigNumber(r,{safe:!0}).round(6).toString()}
                ${this.quote.origin.currency.metadata.symbol}
              </wui-text>`:u`<wui-shimmer width="80px" height="18px" variant="light"></wui-shimmer>`}
        </wui-flex>
      `}let e=ve.getPlainAddress(this.caipAddress)??"",{name:i,image:s}=this.getWalletProperties({namespace:this.namespace}),{icon:n,label:o}=At[this.namespace]??{};return u`
      <wui-flex
        .padding=${["4","3","4","3"]}
        alignItems="center"
        justifyContent="space-between"
        gap="2"
      >
        <wui-wallet-switch
          profileName=${v(this.profileName)}
          address=${v(e)}
          imageSrc=${v(s)}
          alt=${v(i)}
          @click=${this.onConnectOtherWallet.bind(this)}
          data-testid="wui-wallet-switch"
        ></wui-wallet-switch>

        <wui-wallet-switch
          profileName=${v(o)}
          address=${v(e)}
          icon=${v(n)}
          iconSize="xs"
          .enableGreenCircle=${!1}
          alt=${v(o)}
          @click=${this.onConnectOtherWallet.bind(this)}
          data-testid="wui-wallet-switch"
        ></wui-wallet-switch>
      </wui-flex>
    `}initializeNamespace(){let e=E.state.activeChain;this.namespace=e,this.caipAddress=E.getAccountData(e)?.caipAddress,this.profileName=E.getAccountData(e)?.profileName??null,this.unsubscribe.push(E.subscribeChainProp("accountState",i=>this.onAccountStateChanged(i),e))}async fetchTokens(){if(this.namespace){let e;if(this.caipAddress){let{chainId:i,chainNamespace:s}=$.parseCaipAddress(this.caipAddress),n=`${s}:${i}`;e=E.getAllRequestedCaipNetworks().find(r=>r.caipNetworkId===n)}await c.fetchTokens({caipAddress:this.caipAddress,caipNetwork:e,namespace:this.namespace})}}fetchQuote(){if(this.amount&&this.recipient&&this.selectedPaymentAsset&&this.paymentAsset){let{address:e}=this.caipAddress?$.parseCaipAddress(this.caipAddress):{};c.fetchQuote({amount:this.amount.toString(),address:e,sourceToken:this.selectedPaymentAsset,toToken:this.paymentAsset,recipient:this.recipient})}}getWalletProperties({namespace:e}){if(!e)return{name:void 0,image:void 0};let i=this.activeConnectorIds[e];if(!i)return{name:void 0,image:void 0};let s=R.getConnector({id:i,namespace:e});if(!s)return{name:void 0,image:void 0};let n=kt.getConnectorImage(s);return{name:s.name,image:n}}paymentOptionsViewTemplate(){return u`
      <wui-flex flexDirection="column" gap="2">
        <wui-text variant="sm-regular" color="secondary">CHOOSE PAYMENT OPTION</wui-text>
        <wui-flex class="pay-options-container">${this.paymentOptionsTemplate()}</wui-flex>
      </wui-flex>
    `}paymentOptionsTemplate(){let e=this.getPaymentAssetFromTokenBalances();if(this.isFetchingTokenBalances)return u`<w3m-pay-options-skeleton></w3m-pay-options-skeleton>`;if(e.length===0)return u`<w3m-pay-options-empty
        @connectOtherWallet=${this.onConnectOtherWallet.bind(this)}
      ></w3m-pay-options-empty>`;let i={disabled:this.isFetchingQuote};return u`<w3m-pay-options
      class=${Ct(i)}
      .options=${e}
      .selectedPaymentAsset=${v(this.selectedPaymentAsset)}
      .onSelect=${this.onSelectedPaymentAssetChanged.bind(this)}
    ></w3m-pay-options>`}amountWithFeeTemplate(){return this.isFetchingQuote||!this.selectedPaymentAsset||this.quoteError?u`<w3m-pay-fees-skeleton></w3m-pay-fees-skeleton>`:u`<w3m-pay-fees></w3m-pay-fees>`}paymentActionsTemplate(){let e=this.isFetchingQuote||this.isFetchingTokenBalances,i=this.isFetchingQuote||this.isFetchingTokenBalances||!this.selectedPaymentAsset||!!this.quoteError,s=S.formatNumber(this.quote?.origin.amount??0,{decimals:this.quote?.origin.currency.metadata.decimals??0}).toString();return this.selectedExchange?e||i?u`
          <wui-shimmer width="100%" height="48px" variant="light" ?rounded=${!0}></wui-shimmer>
        `:u`<wui-button
        size="lg"
        fullWidth
        variant="accent-secondary"
        @click=${this.onPayWithExchange.bind(this)}
      >
        ${`Continue in ${this.selectedExchange.name}`}

        <wui-icon name="arrowRight" color="inherit" size="sm" slot="iconRight"></wui-icon>
      </wui-button>`:u`
      <wui-flex alignItems="center" justifyContent="space-between">
        <wui-flex flexDirection="column" gap="1">
          <wui-text variant="md-regular" color="secondary">Order Total</wui-text>

          ${e||i?u`<wui-shimmer width="58px" height="32px" variant="light"></wui-shimmer>`:u`<wui-flex alignItems="center" gap="01">
                <wui-text variant="h4-regular" color="primary">${$t(s)}</wui-text>

                <wui-text variant="lg-regular" color="secondary">
                  ${this.quote?.origin.currency.metadata.symbol||"Unknown"}
                </wui-text>
              </wui-flex>`}
        </wui-flex>

        ${this.actionButtonTemplate({isLoading:e,isDisabled:i})}
      </wui-flex>
    `}actionButtonTemplate(e){let i=G(this.quote),{isLoading:s,isDisabled:n}=e,o="Pay";return i.length>1&&this.completedTransactionsCount===0&&(o="Approve"),u`
      <wui-button
        size="lg"
        variant="accent-primary"
        ?loading=${s||this.isPaymentInProgress}
        ?disabled=${n||this.isPaymentInProgress}
        @click=${()=>{i.length>0?this.onSendTransactions():this.onTransfer()}}
      >
        ${o}
        ${s?null:u`<wui-icon
              name="arrowRight"
              color="inherit"
              size="sm"
              slot="iconRight"
            ></wui-icon>`}
      </wui-button>
    `}getPaymentAssetFromTokenBalances(){return this.namespace?(this.tokenBalances[this.namespace]??[]).map(n=>{try{return Pt(n)}catch{return null}}).filter(n=>!!n).filter(n=>{let{chainId:o}=$.parseCaipNetworkId(n.network),{chainId:r}=$.parseCaipNetworkId(this.paymentAsset.network);return j.isLowerCaseMatch(n.asset,this.paymentAsset.asset)?!0:this.selectedExchange?!j.isLowerCaseMatch(o.toString(),r.toString()):!0}):[]}onTokenBalancesChanged(e){this.tokenBalances=e;let[i]=this.getPaymentAssetFromTokenBalances();i&&c.setSelectedPaymentAsset(i)}async onConnectOtherWallet(){await R.connect(),await Ce.open({view:"PayQuote"})}onAccountStateChanged(e){let{address:i}=this.caipAddress?$.parseCaipAddress(this.caipAddress):{};if(this.caipAddress=e?.caipAddress,this.profileName=e?.profileName??null,i){let{address:s}=this.caipAddress?$.parseCaipAddress(this.caipAddress):{};s?j.isLowerCaseMatch(s,i)||(this.resetAssetsState(),this.resetQuoteState(),this.fetchTokens()):Ce.close()}}onSelectedPaymentAssetChanged(e){this.isFetchingQuote||c.setSelectedPaymentAsset(e)}async onTransfer(){let e=Se(this.quote);if(e){if(!j.isLowerCaseMatch(this.selectedPaymentAsset?.asset,e.deposit.currency))throw new Error("Quote asset is not the same as the selected payment asset");let s=this.selectedPaymentAsset?.amount??"0",n=S.formatNumber(e.deposit.amount,{decimals:this.selectedPaymentAsset?.metadata.decimals??0}).toString();if(!S.bigNumber(s).gte(n)){ke.showError("Insufficient funds");return}if(this.quote&&this.selectedPaymentAsset&&this.caipAddress&&this.namespace){let{address:r}=$.parseCaipAddress(this.caipAddress);await c.onTransfer({chainNamespace:this.namespace,fromAddress:r,toAddress:e.deposit.receiver,amount:n,paymentAsset:this.selectedPaymentAsset}),c.setRequestId(e.requestId),Y.push("PayLoading")}}}async onSendTransactions(){let e=this.selectedPaymentAsset?.amount??"0",i=S.formatNumber(this.quote?.origin.amount??0,{decimals:this.selectedPaymentAsset?.metadata.decimals??0}).toString();if(!S.bigNumber(e).gte(i)){ke.showError("Insufficient funds");return}let n=G(this.quote),[o]=G(this.quote,this.completedTransactionsCount);o&&this.namespace&&(await c.onSendTransaction({namespace:this.namespace,transactionStep:o}),this.completedTransactionsCount+=1,this.completedTransactionsCount===n.length&&(c.setRequestId(o.requestId),Y.push("PayLoading")))}onPayWithExchange(){if(this.exchangeUrlForQuote){let e=ve.returnOpenHref("","popupWindow","scrollbar=yes,width=480,height=720");if(!e)throw new Error("Could not create popup window");e.location.href=this.exchangeUrlForQuote;let i=Se(this.quote);i&&c.setRequestId(i.requestId),c.initiatePayment(),Y.push("PayLoading")}}resetAssetsState(){c.setSelectedPaymentAsset(null)}resetQuoteState(){c.resetQuoteState()}};l.styles=be;m([d()],l.prototype,"profileName",void 0);m([d()],l.prototype,"paymentAsset",void 0);m([d()],l.prototype,"namespace",void 0);m([d()],l.prototype,"caipAddress",void 0);m([d()],l.prototype,"amount",void 0);m([d()],l.prototype,"recipient",void 0);m([d()],l.prototype,"activeConnectorIds",void 0);m([d()],l.prototype,"selectedPaymentAsset",void 0);m([d()],l.prototype,"selectedExchange",void 0);m([d()],l.prototype,"isFetchingQuote",void 0);m([d()],l.prototype,"quoteError",void 0);m([d()],l.prototype,"quote",void 0);m([d()],l.prototype,"isFetchingTokenBalances",void 0);m([d()],l.prototype,"tokenBalances",void 0);m([d()],l.prototype,"isPaymentInProgress",void 0);m([d()],l.prototype,"exchangeUrlForQuote",void 0);m([d()],l.prototype,"completedTransactionsCount",void 0);l=m([St("w3m-pay-quote-view")],l);import{openPay as Cs,getExchanges as ks,getPayResult as Ss,getPayError as $s,getIsPaymentInProgress as Ps,pay as As}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/client.mjs";import{PayController as Is}from"/vendor/cdn/esm.sh/@reown/appkit-pay@1.8.17-wc-circular-dependencies-fix.0/es2022/dist/esm/src/controllers/PayController.mjs";var is={network:"eip155:8453",asset:"native",metadata:{name:"Ethereum",symbol:"ETH",decimals:18}},os={network:"eip155:8453",asset:"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",metadata:{name:"USD Coin",symbol:"USDC",decimals:6}},ss={network:"eip155:84532",asset:"native",metadata:{name:"Ethereum",symbol:"ETH",decimals:18}},ns={network:"eip155:1",asset:"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",metadata:{name:"USD Coin",symbol:"USDC",decimals:6}},rs={network:"eip155:10",asset:"0x0b2c639c533813f4aa9d7837caf62653d097ff85",metadata:{name:"USD Coin",symbol:"USDC",decimals:6}},as={network:"eip155:42161",asset:"0xaf88d065e77c8cC2239327C5EDb3A432268e5831",metadata:{name:"USD Coin",symbol:"USDC",decimals:6}},cs={network:"eip155:137",asset:"0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",metadata:{name:"USD Coin",symbol:"USDC",decimals:6}},ls={network:"solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",asset:"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",metadata:{name:"USD Coin",symbol:"USDC",decimals:6}},us={network:"eip155:1",asset:"0xdAC17F958D2ee523a2206206994597C13D831ec7",metadata:{name:"Tether USD",symbol:"USDT",decimals:6}},ms={network:"eip155:10",asset:"0x94b008aA00579c1307B0EF2c499aD98a8ce58e58",metadata:{name:"Tether USD",symbol:"USDT",decimals:6}},ps={network:"eip155:42161",asset:"0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",metadata:{name:"Tether USD",symbol:"USDT",decimals:6}},ds={network:"eip155:137",asset:"0xc2132d05d31c914a87c6611c10748aeb04b58e8f",metadata:{name:"Tether USD",symbol:"USDT",decimals:6}},hs={network:"solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",asset:"Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",metadata:{name:"Tether USD",symbol:"USDT",decimals:6}},fs={network:"solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",asset:"native",metadata:{name:"Solana",symbol:"SOL",decimals:9}};export{Is as PayController,h as W3mPayLoadingView,l as W3mPayQuoteView,w as W3mPayView,as as arbitrumUSDC,ps as arbitrumUSDT,is as baseETH,ss as baseSepoliaETH,os as baseUSDC,ns as ethereumUSDC,us as ethereumUSDT,ks as getExchanges,Ps as getIsPaymentInProgress,$s as getPayError,Ss as getPayResult,Cs as openPay,rs as optimismUSDC,ms as optimismUSDT,As as pay,cs as polygonUSDC,ds as polygonUSDT,fs as solanaSOL,ls as solanaUSDC,hs as solanaUSDT};
//# sourceMappingURL=appkit-pay.mjs.map