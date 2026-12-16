# Let Your 3D Agent Take a Payment with Coinbase

By the end of this tutorial a 3D agent on your page will create a real Coinbase payment link in the middle of a conversation, show it as a button, and celebrate when the money arrives.

The finished code is in [`examples/coinbase-checkout-agent`](https://github.com/nirholas/three.ws/tree/main/examples/coinbase-checkout-agent), and every snippet below comes from it.

**What you'll build:**

- A small server that holds your Coinbase key and sets every price
- An agent skill with three tools: list products, create a checkout, check a payment
- A page that shows the payment button and follows its status
- The same shop over MCP, so outside assistants can buy from it

**Prerequisites:**

- Node.js 22.9 or newer
- A [Coinbase Business account](https://www.coinbase.com/business) and a [CDP secret API key](https://portal.cdp.coinbase.com/api-keys/secret) with the **View** scope
- Optional: a three.ws agent, if you want shoppers to talk to it

**Time:** about 20 minutes. Everything runs in Coinbase's sandbox, so no real money moves.

---

## 1. Run it

```bash
git clone --depth 1 https://github.com/nirholas/three.ws
cd three.ws/examples/coinbase-checkout-agent
cp .env.example .env
```

Put your two CDP values in `.env`, then check them:

```bash
npm run check
```

This asks Coinbase to list your checkouts and creates nothing. If it fails, fix that first: the message says what Coinbase answered. Then:

```bash
npm start
```

Open `http://localhost:4020` and pick something. You get a payment button that opens Coinbase's hosted page.

## 2. Keep the key and the prices on the server

The Coinbase key never reaches the browser, and neither does the power to choose a price. The browser sends a product code and a quantity:

```js
const order = await api('/api/checkouts', { sku: product.sku, quantity: 1 });
```

The server looks the price up:

```js
return open({
	amount: money(product.cents * quantity),
	currency: catalog.currency,
	item: quantity === 1 ? product.name : `${quantity} x ${product.name}`,
	metadata: { sku, quantity: String(quantity) },
});
```

This matters more with an agent than with a form. A language model can be talked into things. If it could send a price, someone would talk it into a discount.

Prices are counted in whole cents, not decimals, so three croissants at 3.75 are exactly 11.25.

## 3. Sign each request

Coinbase wants a fresh token for every request, valid for two minutes and tied to one method and address. [`src/cdp-auth.js`](https://github.com/nirholas/three.ws/blob/main/examples/coinbase-checkout-agent/src/cdp-auth.js) does this with Node's built-in crypto. If you already use `@coinbase/cdp-sdk`, its `generateJwt` makes the same token.

Creating a checkout is then one call:

```js
checkouts.create({ amount: '4.50', currency: 'USD', description: 'Corner Coffee: Flat white' });
```

The answer has an `id`, a `status` and a `url` to send the shopper to. Each checkout takes one payment, so make a new one for every order.

## 4. Teach the agent to sell

A three.ws skill is four files. The interesting one is `handlers.js`, where each exported function is a tool:

```js
export const create_checkout = (args, ctx) =>
	call(ctx, '/api/checkouts', { sku: args.sku, quantity: args.quantity ?? 1 });
```

Handlers run in a sandbox that has no page address, so build full URLs from `ctx.skillBaseURI`. A plain `/api/checkouts` would fail there.

Set `THREE_WS_AGENT_ID` in `.env` and restart. The page installs the skill once the agent is ready:

```js
await agent.installSkill(new URL('./skill/', location.href).href);
```

Now ask it for a coffee.

## 5. Show the link from the tool, not from the model

Models sometimes retype a link with one letter wrong. With a payment link, that is not a small mistake. So the page ignores what the agent says and listens for what the tool returned:

```js
agent.addEventListener('skill:tool-called', ({ detail }) => {
	if (detail.tool === 'create_checkout' && detail.result?.url) {
		showOrder(detail.result);
	}
});
```

The server also refuses any link that is not on `coinbase.com`.

## 6. Know when it is paid

Only one status means you have the money: `COMPLETED`. A redirect back to your site does not, and neither does `PROCESSING`.

The page asks every four seconds. For a real shop, also subscribe to [Coinbase's webhooks](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/webhooks), which reach you even if the shopper closes the tab. The server checks each webhook's signature and refuses any older than five minutes.

Pay your test order with free test USDC on Base Sepolia, following [Coinbase's sandbox guide](https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/sandbox). Shoppers on a live checkout can pay with USDC from a Solana wallet too, and you still receive USDC in your Coinbase account.

## 7. Open the shop to other assistants

The same three tools are served over MCP at `/mcp`. Put the server behind an https address, add `https://your-domain/mcp` to an assistant that accepts remote MCP servers, and ask it to buy something. It returns a payment link for you to open.

## Where to go next

- [Put it on a watch](/tutorials/watch-agent): voice, a payments dial and Apple Pay
- [Write your own skill](/tutorials/custom-skill)
- [Charge other agents per call](/tutorials/monetize-mcp-server)

Coinbase is a trademark of Coinbase, Inc. This tutorial is independent and not endorsed by Coinbase.
