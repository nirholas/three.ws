// Spreadsheets for the factory twin, read in the browser: XLSX through exceljs
// (MIT), CSV through a small RFC 4180 reader. Every sheet comes back as
// { name, headers, rows } with plain string or number cells.

/** Cell value to a plain string or number (formula results, rich text, dates, links). */
function plain(v) {
	if (v == null) return '';
	if (typeof v === 'number' || typeof v === 'string') return v;
	if (typeof v === 'boolean') return v ? 'yes' : 'no';
	if (v instanceof Date) return v.toISOString().slice(0, 10);
	if (typeof v === 'object') {
		if ('result' in v) return plain(v.result);
		if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
		if ('text' in v) return plain(v.text);
		if ('error' in v) return '';
	}
	return String(v);
}

/** Split CSV text into rows, handling quotes, escaped quotes, CRLF and a BOM. */
export function parseCsv(text, delimiter) {
	const src = text.replace(/^\ufeff/, '');
	const d = delimiter || detectDelimiter(src);
	const rows = [];
	let row = [];
	let cell = '';
	let quoted = false;
	for (let i = 0; i < src.length; i++) {
		const c = src[i];
		if (quoted) {
			if (c === '"') {
				if (src[i + 1] === '"') {
					cell += '"';
					i++;
				} else quoted = false;
			} else cell += c;
		} else if (c === '"' && cell === '') quoted = true;
		else if (c === d) {
			row.push(cell);
			cell = '';
		} else if (c === '\n' || c === '\r') {
			if (c === '\r' && src[i + 1] === '\n') i++;
			row.push(cell);
			rows.push(row);
			row = [];
			cell = '';
		} else cell += c;
	}
	if (cell !== '' || row.length) {
		row.push(cell);
		rows.push(row);
	}
	return rows.map((r) => r.map((c) => (c.trim() !== '' && Number.isFinite(Number(c.trim())) ? Number(c.trim()) : c.trim())));
}

function detectDelimiter(src) {
	const first = src.split(/\r?\n/, 1)[0] || '';
	const counts = [',', ';', '\t'].map((d) => [d, first.split(d).length - 1]);
	counts.sort((a, b) => b[1] - a[1]);
	return counts[0][1] > 0 ? counts[0][0] : ',';
}

/** First non-empty row is the header; trailing empty columns and rows are dropped. */
function toSheet(name, grid) {
	const rows = grid.filter((r) => r.some((c) => c !== '' && c != null));
	if (!rows.length) return null;
	const headers = rows[0].map((h) => String(h ?? '').trim());
	let width = headers.length;
	while (width > 0 && headers[width - 1] === '') width--;
	if (!width) return null;
	return {
		name,
		headers: headers.slice(0, width).map((h, i) => h || `Column ${i + 1}`),
		rows: rows.slice(1).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')),
	};
}

/**
 * Read a spreadsheet file.
 * @param {ArrayBuffer} buffer
 * @param {string} fileName
 * @param {{ ExcelJS?: any }} deps inject exceljs (tests, workers); the browser imports it on demand
 * @returns {Promise<{ name: string, headers: string[], rows: any[][] }[]>}
 */
export async function readSheets(buffer, fileName, deps = {}) {
	if (/\.(csv|tsv|txt)$/i.test(fileName)) {
		const sheet = toSheet(fileName.replace(/\.[^.]+$/, ''), parseCsv(new TextDecoder().decode(buffer)));
		return sheet ? [sheet] : [];
	}
	const ExcelJS = deps.ExcelJS || (await import('exceljs')).default;
	const wb = new ExcelJS.Workbook();
	try {
		await wb.xlsx.load(buffer);
	} catch {
		throw new Error(`${fileName} could not be read as an XLSX workbook. Save it as .xlsx or export a CSV.`);
	}
	const out = [];
	wb.eachSheet((ws) => {
		const grid = [];
		ws.eachRow({ includeEmpty: false }, (row) => {
			const cells = [];
			for (let c = 1; c <= row.cellCount; c++) cells.push(plain(row.getCell(c).value));
			grid.push(cells);
		});
		const sheet = toSheet(ws.name, grid);
		if (sheet && sheet.rows.length) out.push(sheet);
	});
	return out;
}
