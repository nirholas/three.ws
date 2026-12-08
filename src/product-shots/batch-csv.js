// Batch personalization input for Product Shots.
//
// Columns: prompt (required), aspect (1:1, 4:5, 16:9 or 9:16, default 1:1) and
// copy_line (optional caption). Header names are case-insensitive and "aspect
// ratio" and "copy line" are accepted. Quoted fields may hold commas, doubled
// quotes and line breaks.

import { ASPECTS } from './passes.js';

export const MAX_BATCH_ROWS = 24;
export const MAX_COPY_CHARS = 90;

function splitRecords(text) {
	const rows = [];
	let row = [];
	let field = '';
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if (quoted) {
			if (c === '"' && text[i + 1] === '"') {
				field += '"';
				i++;
			} else if (c === '"') quoted = false;
			else field += c;
		} else if (c === '"' && field === '') quoted = true;
		else if (c === ',') {
			row.push(field);
			field = '';
		} else if (c === '\n' || c === '\r') {
			if (c === '\r' && text[i + 1] === '\n') i++;
			row.push(field);
			field = '';
			rows.push(row);
			row = [];
		} else field += c;
	}
	if (quoted) throw new Error('A quoted field is never closed. Check the quotes in your CSV.');
	if (field !== '' || row.length) {
		row.push(field);
		rows.push(row);
	}
	return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

const HEADER_ALIASES = {
	prompt: 'prompt',
	aspect: 'aspect',
	'aspect ratio': 'aspect',
	aspect_ratio: 'aspect',
	copy: 'copy_line',
	copy_line: 'copy_line',
	'copy line': 'copy_line',
};

/**
 * @returns {{ rows: Array<{ line:number, prompt:string, aspect:string, copyLine:string }> }}
 * @throws Error with a message that names the line and the fix.
 */
export function parseBatchCsv(text) {
	const records = splitRecords(String(text || '').replace(/^\ufeff/, ''));
	if (records.length < 2) throw new Error('Add a header row (prompt, aspect, copy_line) and at least one data row.');
	const header = records[0].map((h) => HEADER_ALIASES[h.trim().toLowerCase()] || null);
	if (!header.includes('prompt')) throw new Error('The first row must be a header with a "prompt" column.');
	const body = records.slice(1);
	if (body.length > MAX_BATCH_ROWS) throw new Error(`A batch holds up to ${MAX_BATCH_ROWS} rows. This one has ${body.length}.`);
	const rows = body.map((record, index) => {
		const line = index + 2;
		const cell = (name) => {
			const at = header.indexOf(name);
			return at === -1 ? '' : String(record[at] ?? '').replace(/\s+/g, ' ').trim();
		};
		const prompt = cell('prompt');
		if (prompt.length < 3 || prompt.length > 600) throw new Error(`Line ${line}: the prompt must be 3 to 600 characters.`);
		const aspect = cell('aspect') || '1:1';
		if (!Object.hasOwn(ASPECTS, aspect)) throw new Error(`Line ${line}: aspect "${aspect}" is not one of ${Object.keys(ASPECTS).join(', ')}.`);
		const copyLine = cell('copy_line');
		if (copyLine.length > MAX_COPY_CHARS) throw new Error(`Line ${line}: the copy line is ${copyLine.length} characters. The limit is ${MAX_COPY_CHARS}.`);
		return { line, prompt, aspect, copyLine };
	});
	return { rows };
}

export const SAMPLE_CSV = [
	'prompt,aspect,copy_line',
	'"a sunlit marble kitchen counter, soft morning light",1:1,"Fresh start, every morning"',
	'"a dark walnut desk beside a rainy window",16:9,"Focus made quiet"',
	'"a mossy stone plinth in a misty forest",9:16,"Grown, not made"',
	'"a white seamless studio table with pastel shadows",4:5,"Clean lines, clear minds"',
	'"a sandy beach at golden hour",1:1,"Summer is a feeling"',
].join('\n');
