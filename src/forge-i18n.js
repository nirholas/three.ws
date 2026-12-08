/**
 * Forge's i18n bridge.
 *
 * pages/forge.html ships its static copy annotated with `data-i18n`, and
 * /i18n.js swaps it at runtime (src/i18n.js). Everything src/forge.js builds in
 * JS (the generate button's waiting labels, the saved count, the quality badge,
 * the delete confirmation) never passed through that layer, so it rendered in
 * English in every locale. This bridge reaches the same runtime through
 * `globalThis.threewsI18n`, the handle /i18n.js publishes, so the page never
 * loads a second copy of the runtime or its catalogs.
 *
 * It follows the home and play bridges (src/home/i18n-home.js,
 * src/game/i18n-play.js) and is kept separate from them because the three
 * surfaces ship in different bundles.
 *
 * Rules:
 *  - Every key lives under `forge.` so it rides the catalog section the page's
 *    markup already loads; JS-only strings sit under `forge.ui.*`.
 *  - The English source is passed at the call site and must equal the value in
 *    public/locales/en.json (tests/forge-i18n-coverage.test.js enforces it).
 *  - Numbers, names and other live values are interpolated as {{vars}}, never
 *    concatenated into the source string, so translators see one sentence and
 *    the translation pipeline masks the placeholders.
 *
 * `t()` never throws and never blocks. Before /i18n.js has loaded its catalog
 * it returns the English source the caller passed.
 */

/**
 * Translate a key, falling back to the English source string.
 * @param {string} key dot-path into the catalog, e.g. 'forge.ui.in_line'
 * @param {string} fallback the English source text, with {{vars}} placeholders
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
export function t(key, fallback, vars) {
	const runtime = globalThis.threewsI18n;
	if (runtime?.t) {
		const hit = runtime.t(key, vars);
		// The runtime echoes the key back on a total miss, and an empty string is
		// a translation that never got filled in. Either way the reader gets the
		// English source rather than "forge.ui.in_line" or a blank button.
		if (typeof hit === 'string' && hit && hit !== key) return hit;
	}
	return interpolate(fallback, vars);
}

/**
 * Pick a form by count and translate it. The catalog carries `.one` and
 * `.other` for every locale; a language with more plural forms phrases each of
 * the two so it reads correctly, as the home and play bridges already do.
 * @param {string} key base key; `.one` and `.other` are appended
 * @param {number} count
 * @param {string} one English singular, with {{count}}
 * @param {string} other English plural, with {{count}}
 * @param {Record<string, string|number>} [vars]
 */
export function plural(key, count, one, other, vars) {
	const merged = { count: formatNumber(count), ...vars };
	return Number(count) === 1 ? t(`${key}.one`, one, merged) : t(`${key}.other`, other, merged);
}

/**
 * Like `t()`, but null while the reader's locale still reads the key in English
 * (the runtime answers a key a locale lacks with the English catalog value).
 * Lets a call site prefer an older sentence the locale has translated over
 * newer copy it has not, rather than drop into English.
 * @param {string} key
 * @param {string} fallback the English source text, equal to en.json
 * @param {Record<string, string|number>} [vars]
 * @returns {string|null}
 */
export function ftIfTranslated(key, fallback, vars) {
	const value = t(key, fallback, vars);
	return value === interpolate(fallback, vars) ? null : value;
}

/** The locale the page is displayed in. */
export function locale() {
	try {
		return globalThis.threewsI18n?.getLocale?.() || globalThis.document?.documentElement?.lang || 'en';
	} catch {
		return 'en';
	}
}

/** A number in the reader's own grouping and digits: 30,000 / 30.000 / ٣٠٬٠٠٠. */
export function formatNumber(value) {
	const n = Number(value);
	if (!Number.isFinite(n)) return String(value);
	try {
		return new Intl.NumberFormat(locale()).format(n);
	} catch {
		return String(n);
	}
}

/** A whole number of seconds in the reader's language: "12s", "12 s", "١٢ ث". */
export function formatSeconds(value) {
	const n = Math.max(0, Math.round(Number(value) || 0));
	try {
		return new Intl.NumberFormat(locale(), { style: 'unit', unit: 'second', unitDisplay: 'narrow' }).format(n);
	} catch {
		return `${n}s`;
	}
}

/**
 * How long ago something happened, short, in the reader's language: "3 min.
 * ago" / "vor 3 Min." / Arabic with Arabic digits. Under a minute reads "now".
 */
export function formatTimeAgo(seconds) {
	const s = Math.max(0, Number(seconds) || 0);
	const [value, unit] =
		s < 60
			? [0, 'second']
			: s < 3600
				? [Math.floor(s / 60), 'minute']
				: s < 86400
					? [Math.floor(s / 3600), 'hour']
					: [Math.floor(s / 86400), 'day'];
	try {
		return new Intl.RelativeTimeFormat(locale(), { numeric: 'auto', style: 'short' }).format(-value, unit);
	} catch {
		return value === 0 ? 'now' : `${value}${unit[0]} ago`;
	}
}

/** A US-dollar price in the reader's own format: $0.50 / 0,50 $ / US$ in Arabic digits. */
export function formatUsd(value) {
	const n = Number(value);
	if (!Number.isFinite(n)) return `$${value}`;
	try {
		return new Intl.NumberFormat(locale(), { style: 'currency', currency: 'USD' }).format(n);
	} catch {
		return `$${n}`;
	}
}

/** A fraction (0..1) as a whole percentage in the reader's language: 42% / 42 % / Arabic digits. */
export function formatPercent(fraction) {
	const n = Math.min(1, Math.max(0, Number(fraction) || 0));
	try {
		return new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(n);
	} catch {
		return `${Math.round(n * 100)}%`;
	}
}

/**
 * The generate button's resting label in the reader's language.
 *
 * The button is translated as one block of markup (`forge.generate` holds the
 * label span and the Enter hint), so its label has no key of its own. Every
 * locale already translates that block, so the label is read out of it rather
 * than duplicated under a second key that would sit untranslated until the
 * next translation run.
 * @param {string} [key] the button's data-i18n-html key
 */
export function generateLabelText(key = 'forge.generate') {
	const markup = t(key, '');
	const label = typeof markup === 'string' ? markup.match(/id="generate-label"[^>]*>([^<]*)</)?.[1]?.trim() : '';
	return label || 'Generate';
}

/**
 * Run `fn` whenever the reader changes language, so copy the script wrote can
 * be written again in the new language. Returns an unsubscribe function.
 * @param {() => void} fn
 */
export function onLocaleChange(fn) {
	if (typeof fn !== 'function' || typeof window === 'undefined') return () => {};
	const handler = () => fn();
	window.addEventListener('i18n:change', handler);
	return () => window.removeEventListener('i18n:change', handler);
}

function interpolate(str, vars) {
	if (typeof str !== 'string' || !vars) return str;
	return str.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}
