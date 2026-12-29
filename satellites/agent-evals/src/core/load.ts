import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { parseTestRowsCsv } from './csv.ts';
import {
	assertScenario,
	scenarioToTestRows,
	validateScenario,
	type ValidationResult,
} from './scenario.ts';
import type { TestRow } from './types.ts';

/** The turns in a scenario file: `.json` is a scenario, `.csv` is the flat row format. */
export async function loadRows(path: string): Promise<TestRow[]> {
	const text = await readFile(path, 'utf8');
	return rowsFromText(text, extname(path).toLowerCase() === '.csv' ? 'csv' : 'json');
}

/** The turns in scenario text: CSV when `format` says so, otherwise a scenario JSON. */
export function rowsFromText(text: string, format: 'json' | 'csv'): TestRow[] {
	if (format === 'csv') return parseTestRowsCsv(text);
	const parsed: unknown = JSON.parse(text);
	assertScenario(parsed);
	return scenarioToTestRows(parsed);
}

/** Loads several files into one list of turns, refusing duplicate turn or session ids across them. */
export async function loadAllRows(paths: readonly string[]): Promise<TestRow[]> {
	const rows: TestRow[] = [];
	const ids = new Set<string>();
	for (const path of paths) {
		for (const row of await loadRows(path)) {
			if (ids.has(row.test_id))
				throw new Error(`${path}: duplicate turn id ${row.test_id} across files`);
			ids.add(row.test_id);
			rows.push(row);
		}
	}
	return rows;
}

export async function validateFile(path: string): Promise<ValidationResult> {
	const text = await readFile(path, 'utf8');
	if (extname(path).toLowerCase() === '.csv') {
		try {
			parseTestRowsCsv(text);
			return { ok: true, issues: [] };
		} catch (err) {
			return {
				ok: false,
				issues: [{ path: '$', message: err instanceof Error ? err.message : String(err) }],
			};
		}
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (err) {
		return {
			ok: false,
			issues: [
				{
					path: '$',
					message: `not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
				},
			],
		};
	}
	return validateScenario(parsed);
}
