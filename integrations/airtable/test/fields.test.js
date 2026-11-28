import { describe, it, expect } from 'vitest';
import { FieldType } from '@airtable/blocks/models';
import {
	LINK_FIELD_TYPES,
	MODEL_FIELD_TYPES,
	PROMPT_FIELD_TYPES,
	STATUS_FIELD_TYPES,
	cellUpdatesFor,
	failureNoteFor,
	fileNameFor,
	hasUsablePrompt,
	storedModelUrl,
} from '../frontend/fields.js';

const GLB = 'https://three.ws/cdn/forge/420980dd-1c07-4830-b0db-0eacd12cf6de.glb';
const result = { glbUrl: GLB, pageUrl: 'https://three.ws/m/420980dd-1c07-4830-b0db-0eacd12cf6de' };
const field = (id, type) => ({ id, type });
const recordWith = (values) => ({
	getCellValue: (f) => values[f.id] ?? null,
	getCellValueAsString: (f) => (values[f.id] == null ? '' : String(values[f.id])),
});

describe('accepted field types', () => {
	it('names only real Airtable field types', () => {
		const real = new Set(Object.values(FieldType));
		for (const type of [...PROMPT_FIELD_TYPES, ...MODEL_FIELD_TYPES, ...LINK_FIELD_TYPES, ...STATUS_FIELD_TYPES]) {
			expect(real.has(type), type).toBe(true);
		}
	});
});

describe('cellUpdatesFor', () => {
	const attachments = field('fldModel', 'multipleAttachments');

	it('appends the GLB to an attachment cell and keeps the files already there', () => {
		const record = recordWith({ fldModel: [{ id: 'att1', url: 'https://example.org/old.glb', filename: 'old.glb', size: 9 }] });
		const updates = cellUpdatesFor({ record, prompt: 'A Brass Lamp!', result, modelField: attachments });
		expect(updates).toEqual({
			fldModel: [
				{ id: 'att1', url: 'https://example.org/old.glb', filename: 'old.glb' },
				{ url: GLB, filename: 'a-brass-lamp.glb' },
			],
		});
	});

	it('writes the GLB link into a URL or text model field', () => {
		const updates = cellUpdatesFor({ record: recordWith({}), prompt: 'lamp', result, modelField: field('fldUrl', 'url') });
		expect(updates).toEqual({ fldUrl: GLB });
	});

	it('fills the optional page and status fields, never overwriting the model field with them', () => {
		const modelField = field('fldUrl', 'url');
		expect(
			cellUpdatesFor({
				record: recordWith({}),
				prompt: 'lamp',
				result,
				modelField,
				linkField: field('fldPage', 'url'),
				statusField: field('fldStatus', 'singleLineText'),
			}),
		).toEqual({ fldUrl: GLB, fldPage: result.pageUrl, fldStatus: 'Done' });
		expect(
			cellUpdatesFor({ record: recordWith({}), prompt: 'lamp', result, modelField, linkField: modelField, statusField: modelField }),
		).toEqual({ fldUrl: GLB });
	});
});

describe('helpers', () => {
	it('builds a safe GLB file name from any prompt', () => {
		expect(fileNameFor('  a ceramic teapot, with a bamboo handle  ')).toBe('a-ceramic-teapot-with-a-bamboo-handle.glb');
		expect(fileNameFor('!!!')).toBe('model.glb');
		expect(fileNameFor('x'.repeat(200))).toBe(`${'x'.repeat(60)}.glb`);
	});

	it('caps the failure note so it fits a status cell', () => {
		expect(failureNoteFor('three.ws is down')).toBe('Failed: three.ws is down');
		expect(failureNoteFor('')).toBe('Failed: unknown error');
		expect(failureNoteFor('y'.repeat(500))).toHaveLength('Failed: '.length + 200);
	});

	it('needs at least three characters of prompt', () => {
		const prompt = field('fldPrompt', 'singleLineText');
		expect(hasUsablePrompt(recordWith({ fldPrompt: ' ab ' }), prompt)).toBe(false);
		expect(hasUsablePrompt(recordWith({ fldPrompt: 'owl' }), prompt)).toBe(true);
	});

	it('finds the stored GLB among attachments, and accepts only https links in text cells', () => {
		const attachments = field('fldModel', 'multipleAttachments');
		const record = recordWith({
			fldModel: [
				{ url: 'https://dl.airtable.com/preview.png', filename: 'preview.png' },
				{ url: 'https://dl.airtable.com/abc', filename: 'lamp.glb' },
			],
		});
		expect(storedModelUrl(record, attachments)).toBe('https://dl.airtable.com/abc');
		const text = field('fldText', 'singleLineText');
		expect(storedModelUrl(recordWith({ fldText: GLB }), text)).toBe(GLB);
		expect(storedModelUrl(recordWith({ fldText: 'http://insecure.example/x.glb' }), text)).toBeNull();
	});
});
