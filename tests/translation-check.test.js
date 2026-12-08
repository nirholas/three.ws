// The translation quality gate behind the multilingual avatar
// (api/_lib/translation-check.js): a line is spoken only when a back-translation
// by a second model agrees with it, and a name or a number in it can never be
// translated, because the model never sees either one.
//
// The model replies these tests replay are real: recorded from the NVIDIA NIM
// lane on 2026-12-08 (tests/fixtures/translation-check-replies.json).

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	CHECK_THRESHOLD,
	COVERAGE_RANGE,
	chrfScore,
	protectedTokens,
	maskTokens,
	unmaskTokens,
	validateTranslation,
	translationModels,
	backTranslationModels,
	checkPasses,
	translateChecked,
	resetModelCooldowns,
} from '../api/_lib/translation-check.js';
import { resolveSpeakLanguage } from '../api/_lib/speak-languages.js';

const recorded = JSON.parse(readFileSync(new URL('./fixtures/translation-check-replies.json', import.meta.url), 'utf8'));
const en = resolveSpeakLanguage('en');
const es = resolveSpeakLanguage('es');
const fr = resolveSpeakLanguage('fr');
const ULTRA = 'nvidia/nemotron-3-ultra-550b-a55b';
const LIGHTNING = 'nvidia/nemotron-3.5-lightning-30b-a3b';
const RIVA = 'nvidia/riva-translate-4b-instruct-v2';

// Answer each chat completion with the recorded reply for (model, target
// language, masked line). `override(model, line)` may substitute a reply or an
// HTTP status. Every request is logged so a test can assert the model order.
function replay({ override } = {}) {
	const calls = [];
	const fetchImpl = async (_url, init) => {
		const req = JSON.parse(init.body);
		const prompt = req.messages[0].content;
		const last = prompt.split('\n').pop();
		const line = last.startsWith('<s0>') ? last.replace(/^<s0>|<\/s0>$/g, '') : JSON.parse(last)['avatar.spoken_line'];
		const to = (prompt.match(/ to ([A-Za-z]+(?: \([^)]*\))?)/) || [])[1];
		calls.push({ model: req.model, to, line });
		const forced = override?.(req.model, line, to);
		if (forced?.status) return new Response('{"status":429,"title":"Too Many Requests"}', { status: forced.status });
		const hit = forced || recorded.exchanges.find((x) => x.model === req.model && x.to === to && x.request === line);
		if (!hit) return new Response(`no recorded reply for ${req.model} -> ${to}: ${line}`, { status: 418 });
		return new Response(JSON.stringify({ choices: [{ message: { content: hit.content } }] }), { status: 200 });
	};
	return { calls, fetchImpl };
}

describe('the threshold is stated in code', () => {
	it('is a chrF bar between the measured broken and faithful lines, plus a coverage range', () => {
		expect(CHECK_THRESHOLD).toBe(40);
		expect(COVERAGE_RANGE).toEqual({ min: 0.75, max: 1.7 });
	});
});

describe('chrfScore', () => {
	it('scores identical lines 100 and unrelated lines low', () => {
		expect(chrfScore('Thank you for waiting.', 'Thank you for waiting.')).toBe(100);
		expect(chrfScore('Thank you for waiting.', 'Click the blue button to start a new conversation.')).toBeLessThan(25);
	});

	it('scores a faithful paraphrase above the bar', () => {
		// Recorded back-translation of the Spanish line, 2026-12-08.
		expect(chrfScore('The order ships in 3 days and costs 49 dollars.', 'The order will be shipped in 3 days and will cost 49 dollars.')).toBeGreaterThan(CHECK_THRESHOLD);
	});

	it('works on scripts written without spaces', () => {
		expect(chrfScore('你好我是你的向导', '你好我是你的向导')).toBe(100);
		expect(chrfScore('你好我是你的向导', '欢迎来到网站')).toBeLessThan(20);
	});
});

describe('protectedTokens', () => {
	it('keeps a full name and a number, never a weekday or a lone place name', () => {
		expect(protectedTokens('My name is Maria Lopez and I will show you around today.')).toEqual(['Maria Lopez']);
		expect(protectedTokens('The order ships in 3 days and costs 49 dollars.')).toEqual(['3', '49']);
		expect(protectedTokens('The meeting has moved from Tuesday to Thursday afternoon.')).toEqual([]);
		expect(protectedTokens('The weather in Tokyo is sunny, with a high of 24 degrees.')).toEqual(['24']);
	});

	it('finds a name at the start of a sentence and after a greeting', () => {
		expect(protectedTokens('David Chen finished the course in first place.')).toEqual(['David Chen']);
		expect(protectedTokens('Hello Maria Lopez, welcome back.')).toEqual(['Maria Lopez']);
	});

	it('keeps domains, inner-capital names, times, prices and unit suffixes whole', () => {
		expect(protectedTokens('Welcome to three.ws.')).toEqual(['three.ws']);
		expect(protectedTokens('Watch it on YouTube at 3:30 for $49.99.')).toEqual(['YouTube', '3:30', '$49.99']);
		expect(protectedTokens('A 3D model in about 2 minutes.')).toEqual(['3D', '2']);
	});

	it('keeps what the caller asks to keep, and only numbers in a non-Latin source', () => {
		expect(protectedTokens('Ask Nova about it.', { keep: ['Nova'] })).toEqual(['Nova']);
		expect(protectedTokens('こんにちは、Maria Lopez さん。3 件あります。', { sourceCode: 'ja' })).toEqual(['3']);
	});
});

describe('mask and unmask', () => {
	it('round-trips a line through placeholders', () => {
		const text = 'My name is Maria Lopez and I have 2 cats.';
		const { masked, tokens } = maskTokens(text, protectedTokens(text));
		expect(masked).toBe('My name is [[T0]] and I have [[T1]] cats.');
		expect(unmaskTokens('Me llamo [[T0]] y tengo [[T1]] gatos.', tokens)).toBe('Me llamo Maria Lopez y tengo 2 gatos.');
	});

	it('rejects a reply that dropped, repeated or invented a placeholder', () => {
		const tokens = ['Maria Lopez'];
		expect(() => unmaskTokens('Me llamo María.', tokens)).toThrow(/missing/);
		expect(() => unmaskTokens('[[T0]] y [[T0]]', tokens)).toThrow(/2 times/);
		expect(() => unmaskTokens('[[T0]] [[T1]]', tokens)).toThrow(/not in the source/);
	});
});

describe('validateTranslation', () => {
	it('strips wrapping quotes and returns the line', () => {
		expect(validateTranslation('"Gracias por esperar."', { source: 'Thank you for waiting.', targetCode: 'es' })).toBe('Gracias por esperar.');
	});

	it('refuses commentary, a wrong length and the wrong script', () => {
		const source = 'Thank you for waiting.';
		expect(() => validateTranslation('Translation: Gracias por esperar.', { source, targetCode: 'es' })).toThrow(/commentary/);
		expect(() => validateTranslation('Sí.', { source: 'Learning a new skill takes patience, practice and a little curiosity every day.', targetCode: 'es' })).toThrow(/length/);
		expect(() => validateTranslation('Thank you for waiting.', { source, targetCode: 'ja' })).toThrow(/script/);
	});

	// Recorded on the 2026-12-08 calibration run: Riva back-translated these
	// Chinese lines word for word, and the raw character ratio (51 to 12) still
	// rejected the English as "not the same length".
	it('measures length by what a character carries, so CJK lines and their English agree', () => {
		expect(validateTranslation('Click the blue button to start a new conversation.', { source: '点击蓝色按钮开始新对话。', targetCode: 'en' })).toBe(
			'Click the blue button to start a new conversation.',
		);
		expect(validateTranslation('Good night, and see you tomorrow.', { source: '晚安，明天见。', targetCode: 'en' })).toBe('Good night, and see you tomorrow.');
		expect(validateTranslation('点击蓝色按钮开始新对话。', { source: 'Click the blue button to start a new conversation.', targetCode: 'zh' })).toBe('点击蓝色按钮开始新对话。');
		expect(() => validateTranslation('A very long reply that is plainly not the same sentence as the source at all, it just keeps going and going.', { source: '晚安。', targetCode: 'en' })).toThrow(/length/);
	});
});

describe('model choice', () => {
	it('translates on the evaluated route and checks on a different model', () => {
		expect(translationModels('es')).toMatchObject({ forward: RIVA, checker: ULTRA });
		expect(translationModels('fr')).toMatchObject({ forward: ULTRA, checker: RIVA });
		for (const l of ['es', 'fr', 'de', 'it', 'zh-CN', 'ja', 'hi', 'vi']) {
			const m = translationModels(l);
			expect(m.checker).not.toBe(m.forward);
		}
	});

	it('never back-translates on the model that translated', () => {
		for (const m of [RIVA, LIGHTNING, ULTRA]) {
			const back = backTranslationModels(m);
			expect(back.forward).not.toBe(m);
			expect(back.checker).not.toBe(m);
		}
		expect(backTranslationModels(ULTRA).forward).toBe(LIGHTNING);
	});

	it('passes only when both the agreement and the coverage hold', () => {
		expect(checkPasses({ score: 80, coverage: 1 })).toBe(true);
		expect(checkPasses({ score: 39.9, coverage: 1 })).toBe(false);
		expect(checkPasses({ score: 80, coverage: 0.7 })).toBe(false);
		expect(checkPasses({ score: 66, coverage: 0.5 })).toBe(false);
		expect(checkPasses({ score: 90, coverage: 1.8 })).toBe(false);
	});
});

describe('translateChecked on recorded replies', () => {
	beforeEach(() => resetModelCooldowns());

	it('carries a name through untranslated and back-translates on a second model', async () => {
		const { calls, fetchImpl } = replay();
		const out = await translateChecked({ text: 'My name is Maria Lopez and I will show you around today.', from: en, to: es, key: 'k', fetchImpl });
		expect(out.text).toBe('Me llamo Maria Lopez y hoy te mostraré el lugar.');
		expect(out.check).toMatchObject({ tokens: ['Maria Lopez'], attempts: 1, translationModel: RIVA, model: LIGHTNING });
		expect(out.check.score).toBeGreaterThanOrEqual(CHECK_THRESHOLD);
		expect(out.check.backTranslation).toBe("My name is Maria Lopez and I'll show you around.");
		// The model never saw the name.
		expect(calls.every((c) => !c.line.includes('Maria'))).toBe(true);
	});

	it('carries numbers through untouched', async () => {
		const { fetchImpl } = replay();
		const out = await translateChecked({ text: 'The order ships in 3 days and costs 49 dollars.', from: en, to: es, key: 'k', fetchImpl });
		expect(out.text).toBe('El pedido se envía en 3 días y cuesta 49 dólares.');
		expect(out.check.tokens).toEqual(['3', '49']);
	});

	it('retries once on the other model when the back-translation disagrees, and speaks the line that passed', async () => {
		const { calls, fetchImpl } = replay();
		const out = await translateChecked({ text: 'I did not understand that. Could you say it another way?', from: en, to: fr, key: 'k', fetchImpl });
		// Ultra's "Pourriez-vous reformuler ?" read back as "Could you rephrase ?" (chrF 44.2).
		expect(calls.map((c) => c.model)).toEqual([ULTRA, LIGHTNING, RIVA, LIGHTNING]);
		expect(out.text).toBe("Je n'ai pas compris. Pouvez-vous le dire d'une autre manière ?");
		expect(out.check).toMatchObject({ attempts: 2, translationModel: RIVA });
		expect(out.check.score).toBeGreaterThanOrEqual(CHECK_THRESHOLD);
	});

	it('refuses a translation of the wrong sentence after the one retry', async () => {
		// Both translators answer with their real reply to a different line.
		const wrong = recorded.exchanges.find((x) => x.model === ULTRA && x.request.startsWith('Click the blue button'));
		const { calls, fetchImpl } = replay({
			override: (model, _line, to) =>
				to === 'French (Français)'
					? { content: model === RIVA ? `<s0>${JSON.parse(wrong.content)['avatar.spoken_line']}</s0>` : wrong.content }
					: null,
		});
		const err = await translateChecked({ text: 'Thank you for waiting.', from: en, to: fr, key: 'k', fetchImpl }).catch((e) => e);
		expect(err.code).toBe('translation_check_failed');
		expect(err.check.attempts).toBe(2);
		expect(err.check.score).toBeLessThan(CHECK_THRESHOLD);
		expect(err.check.backTranslation).toBe('Click the blue button to start a new conversation.');
		expect(calls.filter((c) => c.to === 'French (Français)')).toHaveLength(2);
	});

	it('moves to the fallback model at once when the routed model is rate limited', async () => {
		const { calls, fetchImpl } = replay({ override: (model) => (model === ULTRA ? { status: 429 } : null) });
		const out = await translateChecked({ text: 'I did not understand that. Could you say it another way?', from: en, to: fr, key: 'k', fetchImpl });
		expect(calls.map((c) => c.model)).toEqual([ULTRA, RIVA, LIGHTNING]);
		expect(out.check).toMatchObject({ attempts: 1, translationModel: RIVA });
	});

	it('skips a model that just answered 429 until its cool-down ends', async () => {
		const first = replay({ override: (model) => (model === ULTRA ? { status: 429 } : null) });
		await translateChecked({ text: 'I did not understand that. Could you say it another way?', from: en, to: fr, key: 'k', fetchImpl: first.fetchImpl });
		const second = replay();
		const out = await translateChecked({ text: 'I did not understand that. Could you say it another way?', from: en, to: fr, key: 'k', fetchImpl: second.fetchImpl });
		expect(second.calls.map((c) => c.model)).toEqual([RIVA, LIGHTNING]);
		expect(out.check.translationModel).toBe(RIVA);
		resetModelCooldowns();
		const third = replay();
		await translateChecked({ text: 'I did not understand that. Could you say it another way?', from: en, to: fr, key: 'k', fetchImpl: third.fetchImpl });
		expect(third.calls[0].model).toBe(ULTRA);
	});

	it('reports rate_limited when every model is busy', async () => {
		const { fetchImpl } = replay({ override: () => ({ status: 429 }) });
		await expect(translateChecked({ text: 'Thank you for waiting.', from: en, to: fr, key: 'k', fetchImpl })).rejects.toMatchObject({ code: 'rate_limited' });
	});
});
