// @vitest-environment jsdom
//
// Forge hardening order 160 (2026-12-07, page states): a signed-out visitor who
// presses Generate saw the error panel with a greyed "Try again" as its only
// button. Trying again can only be refused again, so the one obvious next step
// (sign in and come straight back) was a link buried mid-sentence while a dead
// button held the primary spot. The sign-in state now puts a primary "Sign in"
// in Retry's place, and every other error puts Retry back.

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { showSignInAction, clearSignInAction } from '../src/forge-sign-in-action.js';

function mount() {
	document.body.innerHTML = `
		<div class="panel notice error" id="state-error">
			<h3 id="error-title">Sign in to make a 3D model</h3>
			<p id="error-message"></p>
			<div class="row">
				<button class="btn btn--primary" type="button" id="retry">Try again</button>
				<button class="btn btn--ghost is-hidden" type="button" id="generate-anyway">Generate anyway</button>
			</div>
		</div>`;
	return document.getElementById('retry');
}

describe('the sign-in state offers Sign in, not a dead Try again', () => {
	let retry;
	beforeEach(() => {
		retry = mount();
	});

	it('hides Retry and puts a primary Sign in link where it was', () => {
		const a = showSignInAction(retry, { href: '/login?next=%2Fforge', label: 'Sign in' });
		expect(retry.classList.contains('is-hidden')).toBe(true);
		expect(a.tagName).toBe('A');
		expect(a.getAttribute('href')).toBe('/login?next=%2Fforge');
		expect(a.textContent).toBe('Sign in');
		expect(a.classList.contains('btn')).toBe(true);
		expect(a.classList.contains('btn--primary')).toBe(true);
		// In the action row, ahead of the other actions, where Retry sat.
		expect(retry.nextElementSibling).toBe(a);
	});

	it('shows one Sign in however many times the state is entered', () => {
		showSignInAction(retry, { href: '/login', label: 'Sign in' });
		showSignInAction(retry, { href: '/login?next=%2Fforge', label: 'Sign in again' });
		const links = document.querySelectorAll('#state-error .row a.btn');
		expect(links.length).toBe(1);
		expect(links[0].textContent).toBe('Sign in again');
		expect(links[0].getAttribute('href')).toBe('/login?next=%2Fforge');
	});

	it('every other error gets Retry back and loses the Sign in link', () => {
		showSignInAction(retry, { href: '/login', label: 'Sign in' });
		clearSignInAction(retry);
		expect(retry.classList.contains('is-hidden')).toBe(false);
		expect(document.querySelector('#state-error .row a.btn')).toBeNull();
	});

	it('clearing with no Sign in shown leaves Retry alone', () => {
		clearSignInAction(retry);
		expect(retry.classList.contains('is-hidden')).toBe(false);
		expect(retry.nextElementSibling.id).toBe('generate-anyway');
	});
});

describe('the Forge page is wired to it', () => {
	const forgeJs = readFileSync(join(process.cwd(), 'src/forge.js'), 'utf8');
	const body = (name) => {
		const at = forgeJs.indexOf(`function ${name}(`);
		expect(at).toBeGreaterThan(-1);
		return forgeJs.slice(at, forgeJs.indexOf('\n}\n', at));
	};

	it('the sign-in state shows the Sign in action instead of disabling Retry', () => {
		const fn = body('showCreateSignIn');
		expect(fn).toMatch(/showSignInAction\(/);
		expect(fn).not.toMatch(/els\.retry\.disabled\s*=\s*true/);
	});

	it('every error resets it', () => {
		expect(body('showError')).toMatch(/clearSignInAction\(/);
	});
});
