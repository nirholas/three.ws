// The itemized buyer summary as a PDF, built in the browser with pdf-lib so the
// configuration never leaves the device. Lazy-loaded by the buyer page.

const MARGIN = 54;

const fmt = (n, currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);

/** pdf-lib's standard fonts are WinAnsi only: keep what they can draw. */
const ascii = (s) => String(s ?? '').replace(/[^\x20-\x7e\u00a0-\u00ff]/g, '?');

/**
 * @param {{ home: object, quote: {currency:string,base:number,lines:object[],total:number}, link: string, rooms: object[], plan: object }} args
 * @returns {Promise<Uint8Array>}
 */
export async function buildSummaryPdf({ home, quote, link, rooms }) {
	const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
	const doc = await PDFDocument.create();
	doc.setTitle(`${home.name} configuration`);
	doc.setCreator('three.ws Home Configurator');
	const font = await doc.embedFont(StandardFonts.Helvetica);
	const bold = await doc.embedFont(StandardFonts.HelveticaBold);
	let page = doc.addPage([612, 792]);
	let y = 792 - MARGIN;
	const ink = rgb(0.09, 0.09, 0.1), mute = rgb(0.42, 0.42, 0.45), rule = rgb(0.85, 0.85, 0.87);
	const width = 612 - MARGIN * 2;

	const ensure = (h) => {
		if (y - h < MARGIN) {
			page = doc.addPage([612, 792]);
			y = 792 - MARGIN;
		}
	};
	const text = (t, { size = 11, f = font, color = ink, x = MARGIN } = {}) => {
		ensure(size + 6);
		page.drawText(ascii(t), { x, y: y - size, size, font: f, color });
		y -= size + 6;
	};
	const row = (left, right, { f = font, size = 11 } = {}) => {
		ensure(size + 8);
		const r = ascii(right);
		page.drawText(ascii(left), { x: MARGIN, y: y - size, size, font: f, color: ink, maxWidth: width - 100 });
		page.drawText(r, { x: MARGIN + width - f.widthOfTextAtSize(r, size), y: y - size, size, font: f, color: ink });
		y -= size + 8;
	};
	const hr = () => {
		ensure(10);
		page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + width, y }, thickness: 0.6, color: rule });
		y -= 10;
	};

	text(home.name, { size: 22, f: bold });
	if (home.builder?.name) text(`From ${home.builder.name}`, { color: mute });
	text(`Options priced ${home.options.version}. Prepared ${new Date().toISOString().slice(0, 10)}.`, { color: mute, size: 10 });
	y -= 8;
	hr();
	row('Base home', fmt(quote.base, quote.currency), { f: bold });
	let group = '';
	for (const l of quote.lines) {
		if (l.group_label !== group) {
			group = l.group_label;
			y -= 4;
			text(group, { size: 10, color: mute });
		}
		row(`   ${l.label}`, l.price === 0 ? 'Included' : `${l.price > 0 ? '+' : '-'}${fmt(Math.abs(l.price), quote.currency)}`);
	}
	y -= 4;
	hr();
	row('Total', fmt(quote.total, quote.currency), { f: bold, size: 15 });
	y -= 10;
	const named = rooms.filter((r) => r.kind !== 'outdoor');
	if (named.length) {
		text('Rooms', { f: bold, size: 12 });
		for (const r of named) row(r.name, `${r.areaM2.toFixed(1)} m2`);
		y -= 6;
	}
	text('Your configuration', { f: bold, size: 12 });
	text(link, { size: 9, color: mute });
	y -= 10;
	text('Prices are the builder\'s published option prices and exclude taxes, lot costs and financing. The builder confirms the final quote.', { size: 9, color: mute });
	return doc.save();
}
