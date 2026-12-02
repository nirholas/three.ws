import { describe, it, expect } from 'vitest';
import { parseBatchCsv, SAMPLE_CSV, MAX_BATCH_ROWS } from '../src/product-shots/batch-csv.js';

describe('parseBatchCsv', () => {
	it('parses the sample into five rows with defaults and quoted commas', () => {
		const { rows } = parseBatchCsv(SAMPLE_CSV);
		expect(rows).toHaveLength(5);
		expect(rows[0]).toEqual({ line: 2, prompt: 'a sunlit marble kitchen counter, soft morning light', aspect: '1:1', copyLine: 'Fresh start, every morning' });
		expect(rows[1].aspect).toBe('16:9');
	});

	it('defaults aspect to 1:1, accepts header aliases, CRLF and a BOM', () => {
		const { rows } = parseBatchCsv('﻿Prompt,Aspect Ratio,Copy Line\r\nbeach at dawn,,\r\nforest,9:16,Hi\r\n');
		expect(rows.map((r) => r.aspect)).toEqual(['1:1', '9:16']);
		expect(rows[1].copyLine).toBe('Hi');
	});

	it('handles doubled quotes and line breaks inside a field', () => {
		const { rows } = parseBatchCsv('prompt,copy_line\n"a ""quoted"" scene\nover two lines",ok');
		expect(rows[0].prompt).toBe('a "quoted" scene over two lines');
	});

	it.each([
		['', /header row/],
		['prompt\n', /header row/],
		['aspect\n1:1', /"prompt" column/],
		['prompt,aspect\nhello world,2:1', /Line 2: aspect "2:1"/],
		['prompt\nhi', /Line 2: the prompt/],
		['prompt,copy_line\nhello world,' + 'x'.repeat(91), /Line 2: the copy line/],
		['prompt\n"never closed', /quoted field/],
	])('rejects %j with a message that names the fix', (csv, message) => {
		expect(() => parseBatchCsv(csv)).toThrow(message);
	});

	it('caps the batch size', () => {
		const rows = Array.from({ length: MAX_BATCH_ROWS + 1 }, (_, i) => `scene number ${i}`).join('\n');
		expect(() => parseBatchCsv(`prompt\n${rows}`)).toThrow(/up to/);
	});
});
