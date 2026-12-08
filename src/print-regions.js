// The countries a print quote can ship to, shared by the quote endpoint and
// the page that asks for one, so the list a buyer picks from and the codes the
// server accepts can never disagree.
//
// The codes are the 249 assigned ISO 3166-1 alpha-2 countries plus Kosovo
// (XK, user-assigned in ISO but used by every carrier and by Craftcloud); the
// names come from the runtime's Intl data. An explicit list, not "every code
// Intl can name": Intl also names withdrawn codes (DD East Germany, SU, YU,
// ZR, FX...), exceptionally reserved ones (AC, IC, EA...) and the XA/XB
// pseudo-locales, which put "Germany" and "France" in the list twice and let
// a buyer price shipping to a country that no longer exists. A fixed list is
// also the same in Node and in every browser. Pure, no DOM.
const SHIPPABLE = new Set(
	(
		'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ ' +
		'BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR ' +
		'CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
		'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ' +
		'ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ ' +
		'LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ ' +
		'MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF ' +
		'PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI ' +
		'SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR ' +
		'TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
	).split(' '),
);

let regionNames = null;
function names() {
	regionNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
	return regionNames;
}

/** The English name for a shippable two-letter code, or null. */
export function countryName(code) {
	if (typeof code !== 'string' || !SHIPPABLE.has(code)) return null;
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
	for (const code of SHIPPABLE) {
		const name = countryName(code);
		if (name) out.push({ code, name });
	}
	cached = out.sort((x, y) => x.name.localeCompare(y.name, 'en'));
	return cached;
}
