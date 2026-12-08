// The hover gate (scripts/audit-interactive-states.mjs) must not file a gap
// against a control that visibly responds, or people learn to ignore it.
import { describe, expect, it } from 'vitest';
import { gapsIn } from '../scripts/audit-interactive-states.mjs';

describe('audit:states hover coverage', () => {
	it('flags a pointer selector with no hover rule', () => {
		expect(gapsIn('.thing { padding: 4px; color: gray; cursor: pointer; }')).toEqual(['.thing']);
	});

	it('accepts the direct :hover rule', () => {
		expect(gapsIn('.thing { padding: 4px; color: gray; cursor: pointer; } .thing:hover { color: red; }')).toEqual([]);
	});

	// button.lnx-btn and select.ft-input set the cursor on the element-qualified
	// spelling while the component's hover lives on the bare class. Every
	// button.lnx-btn is a .lnx-btn, so .lnx-btn:hover styles it.
	it.each([
		['button.lnx-btn { padding: 4px; color: gray; cursor: pointer; } .lnx-btn:hover { background: blue; }'],
		['select.ft-input { padding: 4px; color: gray; cursor: pointer; } .ft-input:hover { border-color: gray; }'],
		['.wrap button.x-btn { padding: 4px; color: gray; cursor: pointer; } .x-btn:hover { color: red; }'],
	])('treats an element-qualified selector as covered by its class hover: %s', (css) => {
		expect(gapsIn(css)).toEqual([]);
	});

	it('does not count a hover on a child or a modifier class as the qualified element\'s', () => {
		expect(gapsIn('button.x-btn { padding: 4px; color: gray; cursor: pointer; } .x-btn .icon:hover { color: red; }')).toEqual(['button.x-btn']);
		expect(gapsIn('button.x-btn { padding: 4px; color: gray; cursor: pointer; } .x-btn--primary:hover { color: red; }')).toEqual(['button.x-btn']);
	});

	// .hub-tab [role='tab'] fills its tab and takes `color: inherit`, so the
	// .hub-tab:hover recolour (and background) is the button's own feedback.
	it('treats a child that inherits colour from a hovered ancestor as covered', () => {
		expect(
			gapsIn(".tab [role='tab'] { padding: 4px; color: inherit; cursor: pointer; } .tab:hover { color: white; }"),
		).toEqual([]);
	});

	it('does not excuse a child that sets its own colour under a hovered ancestor', () => {
		expect(
			gapsIn(".tab [role='tab'] { padding: 4px; color: gray; cursor: pointer; } .tab:hover { color: white; }"),
		).toEqual([".tab [role='tab']"]);
	});

	it('still flags a bare element when only an unrelated class has hover', () => {
		expect(gapsIn('summary { padding: 4px; color: gray; cursor: pointer; } .other:hover { color: red; }')).toEqual(['summary']);
	});
});
