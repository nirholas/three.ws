// A forward arrow in English ("View all →", "Refine → {{tier}}") points the way
// the reader is going. On a right-to-left page forward is leftward, so the
// translate pipeline must write ← for RTL locales. Model output keeps the
// English glyph, which left ar.json's forge.ui.perk_upsell and forge.ui.refine_to
// pointing back at what the reader had just passed. An arrow between two Latin
// names ("flux → TRELLIS") reads left to right even on an RTL page and stays.
import { describe, expect, it } from 'vitest';
import { mirrorForwardArrows } from '../scripts/lib/i18n-shared.mjs';

describe('mirrorForwardArrows', () => {
	it('points a trailing call-to-action arrow leftward', () => {
		expect(mirrorForwardArrows('احتفظ بـ $THREE للحصول على ما يصل إلى 10× أجيال مجانية →')).toBe(
			'احتفظ بـ $THREE للحصول على ما يصل إلى 10× أجيال مجانية ←',
		);
	});

	it('flips an arrow that leads into a placeholder', () => {
		expect(mirrorForwardArrows('تحسين → {{tier}}')).toBe('تحسين ← {{tier}}');
	});

	it('keeps an arrow between two Latin names', () => {
		expect(mirrorForwardArrows('flux → TRELLIS')).toBe('flux → TRELLIS');
		expect(mirrorForwardArrows('نموذج flux → TRELLIS ثم →')).toBe('نموذج flux → TRELLIS ثم ←');
	});

	it('leaves text without arrows and existing leftward arrows alone', () => {
		expect(mirrorForwardArrows('عرض الكل ←')).toBe('عرض الكل ←');
		expect(mirrorForwardArrows('بدون سهم')).toBe('بدون سهم');
	});

	it('never flips a key name or code', () => {
		expect(mirrorForwardArrows('<kbd>مسافة</kbd> تشغيل · <kbd>←</kbd> <kbd>→</kbd> سحب')).toBe(
			'<kbd>مسافة</kbd> تشغيل · <kbd>←</kbd> <kbd>→</kbd> سحب',
		);
		expect(mirrorForwardArrows('استخدم <code>a → ب</code> ثم →')).toBe('استخدم <code>a → ب</code> ثم ←');
		const sample =
			'<span class="k">const</span> x = 1; <span class="c">// payment.transaction → تجزئة</span>';
		expect(mirrorForwardArrows(sample)).toBe(sample);
	});

	it('flips a menu path inside other markup', () => {
		expect(mirrorForwardArrows('في <strong>الإعدادات → التطبيقات</strong>')).toBe('في <strong>الإعدادات ← التطبيقات</strong>');
	});

	it('is idempotent', () => {
		const once = mirrorForwardArrows('نص → صورة');
		expect(mirrorForwardArrows(once)).toBe(once);
	});
});
