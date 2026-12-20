import { createWatchServer } from './server.js';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4030);
const { app, pairing, live, wallet, buyAhead } = createWatchServer({
	announce: (code) => console.log(`Pairing code: ${code} (works once, for 10 minutes)`),
});

app.listen(port, host, () => {
	console.log(`Watch agent: http://localhost:${port}`);
	console.log(live ? 'LIVE: real money.' : 'Sandbox: every payment is simulated.');
	if (!process.env.CDP_API_KEY_ID) console.log('No Coinbase key: payments and Apple Pay are off until .env has one.');
	if (!wallet) console.log('No WALLET_ADDRESS: the dial stays empty until .env has one.');
	if (buyAhead.configured) console.log(`Buying ahead: pays from ${buyAhead.address} on Base Sepolia, a testnet, after you confirm on the watch.`);
	pairing.issue();
});
