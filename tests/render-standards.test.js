import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	STAGE,
	EXPOSURE,
	LENS,
	PIXEL_RATIO,
	ORBIT,
	cappedPixelRatio,
	prefersReducedMotion,
	idleMotionAllowed,
	bindAutoRotate,
} from '../src/render/standards.js';
import * as kit from '../src/render/index.js';
import { cappedPixelRatio as studioCappedPixelRatio } from '../src/render/studio-look.js';
import { QUALITY_TIERS } from '../src/shared/cinematic-render.js';

/** A window whose reduced-motion preference the test controls. */
function fakeWindow(reduce) {
	const listeners = new Set();
	const query = {
		matches: reduce,
		addEventListener: (type, fn) => type === 'change' && listeners.add(fn),
		removeEventListener: (type, fn) => type === 'change' && listeners.delete(fn),
	};
	return {
		matchMedia: (q) => (q === '(prefers-reduced-motion: reduce)' ? query : { matches: false }),
		set(next) {
			query.matches = next;
			for (const fn of listeners) fn();
		},
		listeners,
	};
}

describe('STAGE', () => {
	it('is the hex mirror of the --stage-* tokens in tokens.css', () => {
		const css = readFileSync(new URL('../public/tokens.css', import.meta.url), 'utf8');
		const token = (name) => {
			const m = css.match(new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})\\b`));
			if (!m) throw new Error(`${name} is not a six-digit hex in tokens.css`);
			return Number.parseInt(m[1], 16);
		};
		expect(STAGE).toEqual({
			black: token('--stage-black'),
			deep: token('--stage-deep'),
			base: token('--stage'),
			lift: token('--stage-lift'),
			glow: token('--stage-glow'),
		});
	});

	it('is neutral: no stage stop carries a colour cast', () => {
		for (const value of Object.values(STAGE)) {
			const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
			expect(r === g && g === b).toBe(true);
		}
	});
});

describe('ladders', () => {
	it('exposure runs neutral, stage, world', () => {
		expect(EXPOSURE).toEqual({ neutral: 1.0, stage: 1.1, world: 1.15 });
	});

	it('lens widens from tele to immersive', () => {
		const rungs = [LENS.tele, LENS.portrait, LENS.standard, LENS.wide, LENS.immersive];
		expect(rungs).toEqual([28, 35, 45, 55, 75]);
		expect([...rungs].sort((a, b) => a - b)).toEqual(rungs);
	});

	it('pixel ratio never goes above 2 or below 1', () => {
		expect(PIXEL_RATIO).toEqual({ high: 2, medium: 1.5, low: 1 });
	});

	it('orbit has one damping factor and a turntable slow enough to read', () => {
		expect(ORBIT.dampingFactor).toBe(0.08);
		expect(ORBIT.autoRotateSpeed).toBeLessThanOrEqual(1);
	});

	it('cannot be edited at runtime', () => {
		for (const ladder of [STAGE, EXPOSURE, LENS, PIXEL_RATIO, ORBIT]) expect(Object.isFrozen(ladder)).toBe(true);
	});
});

describe('cappedPixelRatio', () => {
	it('caps a dense screen at the high rung by default', () => {
		expect(cappedPixelRatio(undefined, 3)).toBe(2);
	});
	it('passes a ratio under the cap through', () => {
		expect(cappedPixelRatio(PIXEL_RATIO.high, 1.25)).toBe(1.25);
	});
	it('honours a lower rung', () => {
		expect(cappedPixelRatio(PIXEL_RATIO.medium, 3)).toBe(1.5);
	});
	it('never drops below 1, including with no device ratio at all', () => {
		expect(cappedPixelRatio(PIXEL_RATIO.high, 0.5)).toBe(1);
		expect(cappedPixelRatio(PIXEL_RATIO.high, undefined)).toBe(1);
	});
});

describe('reduced motion', () => {
	it('reads the system preference', () => {
		expect(prefersReducedMotion(fakeWindow(true))).toBe(true);
		expect(prefersReducedMotion(fakeWindow(false))).toBe(false);
	});
	it('allows idle motion only when the visitor has not asked for less', () => {
		expect(idleMotionAllowed(fakeWindow(false))).toBe(true);
		expect(idleMotionAllowed(fakeWindow(true))).toBe(false);
	});
	it('treats a scope with no matchMedia (a worker, Node) as no preference', () => {
		expect(prefersReducedMotion({})).toBe(false);
		expect(idleMotionAllowed({})).toBe(true);
	});
	it('survives a matchMedia that throws', () => {
		const win = { matchMedia: () => { throw new Error('blocked'); } };
		expect(prefersReducedMotion(win)).toBe(false);
	});
});

describe('bindAutoRotate', () => {
	it('turns the turntable on when motion is allowed', () => {
		const controls = { autoRotate: false, autoRotateSpeed: 2 };
		bindAutoRotate(controls, { win: fakeWindow(false) });
		expect(controls.autoRotate).toBe(true);
	});

	it('keeps it off under reduced motion', () => {
		const controls = { autoRotate: true, autoRotateSpeed: 2 };
		bindAutoRotate(controls, { win: fakeWindow(true) });
		expect(controls.autoRotate).toBe(false);
	});

	it('follows the preference when it changes while the page is open', () => {
		const win = fakeWindow(false);
		const controls = { autoRotate: false };
		bindAutoRotate(controls, { win });
		win.set(true);
		expect(controls.autoRotate).toBe(false);
		win.set(false);
		expect(controls.autoRotate).toBe(true);
	});

	it('stops following once detached', () => {
		const win = fakeWindow(false);
		const controls = { autoRotate: false };
		const detach = bindAutoRotate(controls, { win });
		detach();
		expect(win.listeners.size).toBe(0);
		win.set(true);
		expect(controls.autoRotate).toBe(true);
	});

	it('leaves the speed alone unless one is given', () => {
		const controls = { autoRotate: false, autoRotateSpeed: 0.35 };
		bindAutoRotate(controls, { win: fakeWindow(false) });
		expect(controls.autoRotateSpeed).toBe(0.35);
		bindAutoRotate(controls, { win: fakeWindow(false), speed: ORBIT.autoRotateSpeed });
		expect(controls.autoRotateSpeed).toBe(0.5);
	});

	it('stays off when the surface disabled its turntable', () => {
		const controls = { autoRotate: true };
		bindAutoRotate(controls, { enabled: false, win: fakeWindow(false) });
		expect(controls.autoRotate).toBe(false);
	});
});

describe('the pipelines read the vocabulary', () => {
	it('the render kit exports it', () => {
		expect(kit.STAGE).toBe(STAGE);
		expect(kit.EXPOSURE).toBe(EXPOSURE);
		expect(kit.LENS).toBe(LENS);
		expect(kit.PIXEL_RATIO).toBe(PIXEL_RATIO);
		expect(kit.ORBIT).toBe(ORBIT);
		expect(kit.bindAutoRotate).toBe(bindAutoRotate);
		expect(kit.idleMotionAllowed).toBe(idleMotionAllowed);
	});

	it('the studio look and the kit share one cappedPixelRatio', () => {
		expect(studioCappedPixelRatio).toBe(cappedPixelRatio);
		expect(kit.cappedPixelRatio).toBe(cappedPixelRatio);
	});

	it('the cinematic quality tiers cap at the pixel-ratio rungs', () => {
		expect(QUALITY_TIERS.high.pixelRatioCap).toBe(PIXEL_RATIO.high);
		expect(QUALITY_TIERS.medium.pixelRatioCap).toBe(PIXEL_RATIO.medium);
		expect(QUALITY_TIERS.mobile.pixelRatioCap).toBe(PIXEL_RATIO.low);
	});

	it('applyCinematicDefaults exposes at the world rung by default', async () => {
		const { applyCinematicDefaults } = await import('../src/shared/cinematic-render.js');
		const renderer = { shadowMap: {}, setPixelRatio: vi.fn() };
		applyCinematicDefaults(renderer, { tier: 'high' });
		expect(renderer.toneMappingExposure).toBe(EXPOSURE.world);
		expect(renderer.setPixelRatio).toHaveBeenCalledWith(cappedPixelRatio(PIXEL_RATIO.high));
	});
});
