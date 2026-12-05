/**
 * Where the Forge engine picker moves a user whose selected engine cannot take
 * their reference photos.
 *
 * The picker used to jump to the catalog's standing photo default and, when
 * that lane was not configured, to the first enabled button in catalog order.
 * On 2026-12-05 the default (`trellis`) was unconfigured and the first enabled
 * photo-capable button was Meshy, a bring-your-own-key engine with no house
 * key, so a user who attached a photo to a free text-only draft was moved onto
 * an engine that answered "needs your API key" while the free Hugging Face
 * lane sat healthy two buttons earlier.
 */

import { describe, it, expect } from 'vitest';
import { pickFallbackEngine } from '../src/forge-engine-fallback.js';

const engine = (id, extra = {}) => ({ id, disabled: false, byok: '', houseKey: false, free: false, health: 'ok', ...extra });

// The live catalog order with the text-only NVIDIA preview disabled by a photo.
const LIVE = [
	engine('nvidia', { disabled: true, free: true, health: 'degraded' }),
	engine('huggingface', { free: true }),
	engine('meshy', { byok: 'meshy', health: 'byok' }),
	engine('tripo', { byok: 'tripo', health: 'byok' }),
	engine('hunyuan3d', { free: true }),
	engine('pixal3d', { free: true }),
];

describe('pickFallbackEngine', () => {
	it('never lands on a keyless BYOK engine while a free one is enabled', () => {
		expect(pickFallbackEngine(LIVE, { preferId: 'trellis' })).toBe('huggingface');
	});

	it('honours the standing default when it is enabled', () => {
		expect(pickFallbackEngine(LIVE, { preferId: 'hunyuan3d' })).toBe('hunyuan3d');
	});

	it('skips a standing default that is a keyless BYOK engine', () => {
		expect(pickFallbackEngine(LIVE, { preferId: 'meshy' })).toBe('huggingface');
	});

	it('prefers a healthy free lane over a busy one', () => {
		const list = [engine('huggingface', { free: true, health: 'degraded' }), engine('hunyuan3d', { free: true })];
		expect(pickFallbackEngine(list)).toBe('hunyuan3d');
	});

	it('takes a busy free lane over a paid one', () => {
		const list = [engine('meshy', { byok: 'meshy', houseKey: true }), engine('huggingface', { free: true, health: 'degraded' })];
		expect(pickFallbackEngine(list)).toBe('huggingface');
	});

	it('takes a BYOK engine with a house key before a keyless one', () => {
		const list = [engine('tripo', { byok: 'tripo' }), engine('meshy', { byok: 'meshy', houseKey: true })];
		expect(pickFallbackEngine(list)).toBe('meshy');
	});

	it('falls back to a keyless BYOK engine only when nothing else is enabled', () => {
		const list = [engine('huggingface', { free: true, disabled: true }), engine('meshy', { byok: 'meshy' })];
		expect(pickFallbackEngine(list)).toBe('meshy');
	});

	it('returns null when every engine is disabled', () => {
		expect(pickFallbackEngine([engine('huggingface', { disabled: true })])).toBe(null);
	});
});
