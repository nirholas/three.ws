// The countries a print quote can ship to, shared by the quote endpoint and
// the page that asks for one, so the list a buyer picks from and the codes the
// server accepts can never disagree.
//
// The list is ISO 3166 alpha-2 as the runtime's own Intl data knows it, minus
// the codes that name no place a parcel can go. Pure, no DOM.

// Two-letter codes Intl names that are not countries anything ships to:
// unions, the "unknown" and "outlying" placeholders. "UK" gets its own answer
// because buyers type it for what ISO 3166 calls GB.
const NOT_A_COUNTRY = new Set(['EU', 'EZ', 'UN', 'QO', 'ZZ', 'UK']);

let regionNames = null;
function names() {
	regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
	return regionNames;
}

/** The English name for a shippable two-letter code, or null. */
export function countryName(code) {
	if (typeof code !== 'string' || !/^[A-Z]{2}$/.test(code) || NOT_A_COUNTRY.has(code)) return null;
	const name = names().of(code);
	return name && name !== code ? name : null;
}

/**
 * The country a quote ships to, or why it cannot be used. An empty value is
 * the US default; a value the buyer did send is never swapped for another,
 * because shipping priced to the wrong country is a wrong price.
 * @returns {{ code: string, name: string } | { error: string }}
 */
export function resolveCountry(value) {
	if (value === undefined || value === null || value === '') return { code: 'US', name: 'United States' };
	const code = typeof value === 'string' ? value.trim() : '';
	if (code === 'UK') return { error: 'Use GB, the two-letter country code for the United Kingdom.' };
	const name = countryName(code);
	if (!name) {
		return {
			error: `"${String(value).slice(0, 12)}" is not a country Craftcloud can ship to. Pick a country, sent as its two-letter country code (ISO 3166, for example US, DE or GB).`,
		};
	}
	return { code, name };
}

let cached = null;
/** Every shippable country as { code, name }, sorted by name. */
export function shipCountries() {
	if (cached) return cached;
	const out = [];
	for (let a = 65; a <= 90; a += 1) {
		for (let b = 65; b <= 90; b += 1) {
			const code = String.fromCharCode(a, b);
			const name = countryName(code);
			if (name) out.push({ code, name });
		}
	}
	cached = out.sort((x, y) => x.name.localeCompare(y.name, 'en'));
	return cached;
}
