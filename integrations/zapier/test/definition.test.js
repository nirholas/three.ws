'use strict';

// The app definition against Zapier's own schema (the check `zapier-platform
// validate` runs) and against the parts of Zapier's integration review that can
// be checked mechanically: labels, descriptions, help text and samples.

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { validateAppDefinition } = require('zapier-platform-schema');
const App = require('../index');

// The CLI sends functions to the schema as '$func$<arity>$f$' strings.
const serialize = (value) => {
	if (typeof value === 'function') return `$func$${value.length}$f$`;
	if (Array.isArray(value)) return value.map(serialize);
	if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, serialize(v)]));
	return value;
};

const DASHES = /[\u2013\u2014]/;
const titleCase = (label) =>
	label.split(' ').every((word, i) => /^[A-Z0-9(]/.test(word) || (i > 0 && ['or', 'and', 'a', 'an', 'the', 'to', 'of', 'by', 'in'].includes(word)));

const operations = () => [
	...Object.values(App.triggers).map((t) => ({ kind: 'trigger', ...t })),
	...Object.values(App.creates).map((c) => ({ kind: 'create', ...c })),
	...Object.values(App.searches).map((s) => ({ kind: 'search', ...s })),
];

describe('app definition', () => {
	it('passes the Zapier platform schema', () => {
		const { errors } = validateAppDefinition(serialize(App));
		assert.deepEqual(
			errors.map((e) => `${e.property}: ${e.message}`),
			[],
		);
	});

	it('meets the review rules for labels, descriptions and samples', () => {
		for (const op of operations()) {
			const where = `${op.kind} ${op.key}`;
			const { label, description, hidden } = op.display;
			assert.ok(titleCase(label), `${where}: label "${label}" is in Title Case`);
			assert.ok(description.endsWith('.'), `${where}: description ends with a period`);
			assert.ok(!DASHES.test(label + description), `${where}: no en or em dashes`);
			if (op.kind === 'trigger' && !hidden) assert.match(description, /^Triggers when /, `${where}: trigger descriptions start "Triggers when"`);
			if (op.kind === 'search') assert.match(label, /^Find /, `${where}: search labels start "Find"`);
			const sample = op.operation.sample;
			assert.ok(sample && typeof sample === 'object' && Object.keys(sample).length > 0, `${where}: has a sample`);
			assert.ok(sample.id !== undefined || op.key === 'generate_model' || op.key === 'find_generation', `${where}: sample has an id`);
			for (const field of op.operation.inputFields || []) {
				if (typeof field === 'function') continue;
				assert.ok(field.helpText && field.helpText.length >= 10, `${where}.${field.key}: has help text`);
				assert.ok(!DASHES.test(field.helpText + field.label), `${where}.${field.key}: no en or em dashes`);
			}
			for (const field of op.operation.outputFields || []) {
				assert.ok(field.label, `${where} output ${field.key}: has a label`);
				assert.ok(field.key.replace(/\[\]$/, '').split('__')[0] in sample, `${where} output ${field.key}: appears in the sample`);
			}
		}
	});

	it('connects with an API key from the dashboard and labels the connection', () => {
		assert.equal(App.authentication.type, 'custom');
		assert.deepEqual(
			App.authentication.fields.map((f) => [f.key, f.type, f.required]),
			[['apiKey', 'password', true]],
		);
		assert.match(App.authentication.fields[0].helpText, /three\.ws\/dashboard\/api-keys/);
		assert.equal(App.authentication.connectionLabel(null, { inputData: { userId: 'f01d5bf4-b475-4e32' } }), 'three.ws account f01d5bf4');
	});
});
