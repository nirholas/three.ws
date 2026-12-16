// Turns a spoken sentence into one action. A fixed grammar, not a language model: on a
// watch it answers instantly, and the same words always do the same thing with money.

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** "twenty five" → "25", "two hundred and ten" → "210". Other words stay as they are. */
export function wordsToDigits(text) {
	const out = [];
	let value = null;
	const flush = () => {
		if (value !== null) out.push(String(value));
		value = null;
	};
	const words = text.replace(/([a-z])-([a-z])/g, '$1 $2').split(/\s+/);
	words.forEach((word, i) => {
		const one = ONES.indexOf(word);
		if (one >= 0) {
			// "twenty five" joins; "two four" is two separate numbers.
			if (value !== null && one < 10 && value % 10 === 0 && value > 0 && value % 100 !== 10) value += one;
			else if (value !== null && value >= 100 && value % 100 === 0) value += one;
			else {
				flush();
				value = one;
			}
		} else if (TENS[word]) {
			if (value !== null && value >= 100 && value % 100 === 0) value += TENS[word];
			else {
				flush();
				value = TENS[word];
			}
		} else if (word === 'hundred' && value !== null && value > 0 && value < 10) {
			value *= 100;
		} else if (word === 'and' && value !== null && value >= 100 && (ONES.includes(words[i + 1]) || TENS[words[i + 1]])) {
			// "two hundred and ten": keep going
		} else {
			flush();
			out.push(word);
		}
	});
	flush();
	return out.join(' ');
}

const AMOUNT = /(?:\$\s*)?(\d+(?:\.\d{1,2})?)(?!\d|\.\d)\s*(dollars?|bucks?|usdc|usd)?(?:\s+(?:and\s+)?(\d{1,2})\s*cents?)?/;

function findAmount(text) {
	const m = text.match(AMOUNT);
	if (!m) return null;
	const [whole, part = ''] = m[1].split('.');
	let cents = Number(whole) * 100 + Number(part.padEnd(2, '0'));
	if (m[3] && !part) cents += Number(m[3]);
	return { cents, rest: text.slice(m.index + m[0].length).trim() };
}

function findProduct(text, products) {
	const padded = ` ${text.replace(/s\b/g, '')} `;
	let best = null;
	for (const product of products) {
		for (const name of [product.name, ...(product.words || [])]) {
			const needle = name.toLowerCase().replace(/s\b/g, '');
			if (padded.includes(` ${needle} `) && needle.length > (best?.length ?? 0)) best = { product, length: needle.length };
		}
	}
	return best?.product ?? null;
}

/**
 * @param {string} spoken
 * @param {{ products: { sku: string, name: string, words?: string[] }[] }} catalog
 */
export function parseCommand(spoken, { products }) {
	const text = wordsToDigits(
		String(spoken).toLowerCase().replace(/(\d),(\d{3})\b/g, '$1$2').replace(/[?!,;:"]/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim(),
	);
	if (!text) return { type: 'unknown' };
	const amount = findAmount(text);

	if (/\b(did|has|have|is)\b.*\b(paid|pay|arrived|gone through|go through)\b/.test(text)) return { type: 'status' };
	if (/\b(top up|topup|add|apple pay|load)\b/.test(text)) return { type: 'topup', cents: amount?.cents ?? null };
	if (/\b(balance|how much (do|have) i (have|got))\b/.test(text)) return { type: 'balance' };
	if (/\b(show|see|list|what|how much|any|recent|my)\b.*\b(payments?|transactions?|activity|history|came in|earn(ed)?|receive[d]?|made?)\b/.test(text)) {
		return { type: 'activity', today: /\btoday\b/.test(text) };
	}
	const product = findProduct(text, products);
	if (product) {
		const count = text.match(/\b(\d{1,2})\b(?!\s*(?:dollars?|bucks?|cents?))/);
		return { type: 'sell', sku: product.sku, quantity: count ? Number(count[1]) : 1 };
	}
	if (amount && /\b(charge|request|invoice|bill|collect|payment link|checkout|link|take)\b/.test(text)) {
		const note = amount.rest.replace(/^(for|from)\s+/, '').replace(/^(a|an|the)\s+/, '').trim();
		const label = note.slice(0, 80) || 'payment';
		return { type: 'request', cents: amount.cents, note: label[0].toUpperCase() + label.slice(1) };
	}
	return { type: 'unknown' };
}
