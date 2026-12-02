import { describe, it, expect } from 'vitest';
import { strictMatch } from '../src/twin/catalog-match.js';

const items = [
	{ id: 'object:a', title: 'Industrial Lamp', tags: ['light'] },
	{ id: 'object:b', title: 'Workbench 02', tags: ['bench', 'tool'] },
	{ id: 'object:c', title: 'Metal Shelving Unit', tags: ['rack'] },
];

describe('strictMatch', () => {
	it('accepts an item that covers every word of the name', () => {
		expect(strictMatch('Workbench 3', items)?.id).toBe('object:b');
	});
	it('rejects a partial match, so a block is shown instead of a wrong model', () => {
		expect(strictMatch('CNC Mill', items)).toBeNull();
		expect(strictMatch('Industrial Press', items)).toBeNull();
	});
	it('rejects names with no meaningful word', () => {
		expect(strictMatch('M1', items)).toBeNull();
	});
});
