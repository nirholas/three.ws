// scripts/fetch-mhr-assets.mjs builds the CPU Python environment the MHR
// template data step runs in. On a host whose python3 has no ensurepip (Debian
// and Ubuntu without python3-venv, this devbox included) `python3 -m venv`
// exits 1, so a clean-cache rebuild died before the template could be rebuilt.
// The plan must never depend on ensurepip when uv is available, and must say
// what to install when neither works.

import { describe, it, expect } from 'vitest';
import { venvSteps } from '../scripts/fetch-mhr-assets.mjs';

const VENV = '/cache/mhr/venv';

describe('fetch-mhr-assets venvSteps', () => {
	it('creates the venv with uv and installs through it when python3 has no ensurepip', () => {
		const steps = venvSteps({ venvDir: VENV, uv: '/usr/local/bin/uv', ensurepip: false });
		expect(steps[0]).toEqual(['/usr/local/bin/uv', ['venv', '--python', 'python3', VENV]]);
		const installs = steps.slice(1);
		expect(installs.length).toBeGreaterThan(0);
		for (const [cmd, args] of installs) {
			expect(cmd).toBe('/usr/local/bin/uv');
			expect(args.slice(0, 4)).toEqual(['pip', 'install', '--python', `${VENV}/bin/python`]);
		}
		expect(steps.flatMap(([, a]) => a)).not.toContain('-m');
	});

	it('installs the same pinned packages on either path', () => {
		const pins = (steps) => steps.slice(1).flatMap(([, a]) => a).filter((x) => /==/.test(x)).sort();
		const viaUv = pins(venvSteps({ venvDir: VENV, uv: 'uv', ensurepip: false }));
		const viaPip = pins(venvSteps({ venvDir: VENV, uv: null, ensurepip: true }));
		expect(viaUv).toEqual(viaPip);
		expect(viaUv).toContain('mhr==1.0.1');
		expect(viaUv).toContain('torch==2.15.0');
	});

	it('keeps the CPU torch index on the uv path', () => {
		const steps = venvSteps({ venvDir: VENV, uv: 'uv', ensurepip: false });
		const torch = steps.find(([, a]) => a.includes('torch==2.15.0'));
		expect(torch[1]).toContain('https://download.pytorch.org/whl/cpu');
	});

	it('uses python3 -m venv and its pip when uv is missing and ensurepip works', () => {
		const steps = venvSteps({ venvDir: VENV, uv: null, ensurepip: true });
		expect(steps[0]).toEqual(['python3', ['-m', 'venv', VENV]]);
		for (const [cmd, args] of steps.slice(1)) {
			expect(cmd).toBe(`${VENV}/bin/pip`);
			expect(args[0]).toBe('install');
		}
	});

	it('refuses with the fix when neither uv nor ensurepip is available', () => {
		expect(() => venvSteps({ venvDir: VENV, uv: null, ensurepip: false })).toThrow(/uv|python3-venv/);
	});
});
