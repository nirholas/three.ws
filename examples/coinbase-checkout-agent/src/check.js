// Asks Coinbase to list checkouts: proves the key works without creating anything.
import { loadShop } from './config.js';

const { checkouts, mode } = loadShop();
try {
	const { checkouts: found = [] } = await checkouts.list();
	console.log(`The key works (${mode}). Coinbase returned ${found.length} recent checkout(s).`);
} catch (err) {
	console.error(err.message);
	process.exitCode = 1;
}
