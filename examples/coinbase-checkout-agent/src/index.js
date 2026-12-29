import { createApp, shopRoutes } from './app.js';
import { connected, loadShop } from './config.js';

const { shop, mode } = loadShop();
const port = Number(process.env.PORT || 4020);

createApp({
	routes: shopRoutes({
		shop,
		webhookSecret: process.env.COINBASE_WEBHOOK_SECRET,
		agentId: process.env.THREE_WS_AGENT_ID,
	}),
}).listen(port, '127.0.0.1', () => {
	console.log(`${shop.name} is open at http://localhost:${port}`);
	console.log(mode === 'live' ? 'LIVE: shoppers pay real money.' : 'Sandbox: payments are simulated.');
	if (!connected()) console.log('No Coinbase key yet. Copy .env.example to .env and fill in the two CDP values.');
});
