/**
 * A "your model is ready" link opened signed out on another device
 * (forge-hardening 74).
 *
 * The bell, push and email all link to /forge?share=<id>. A private model only
 * opens for its maker, so on a phone where the creator is not signed in that
 * link answered "This shared creation isn't available" and stopped there: no way
 * through sign-in and back to the model. The miss now depends on who is looking:
 * a signed-out visitor is offered sign-in that returns to the same link, and
 * only a signed-in visitor (or one whose state is unknown) is told the model is
 * gone.
 */
import { describe, it, expect } from 'vitest';
import { sharedCreationMiss } from '../src/forge-shared-miss.js';

const loc = { pathname: '/forge', search: '?share=3f2a9c1e-1111-4111-8111-111111111111', hash: '' };

describe('sharedCreationMiss', () => {
	it('offers sign-in that comes back to the same model when the visitor is signed out', () => {
		const miss = sharedCreationMiss('out', loc);
		expect(miss.signIn).not.toBeNull();
		const href = new URL(miss.signIn.href, 'https://three.ws');
		expect(href.pathname).toBe('/login');
		expect(href.searchParams.get('next')).toBe('/forge?share=3f2a9c1e-1111-4111-8111-111111111111');
		expect(miss.title).toMatch(/sign in/i);
		expect(miss.message).toMatch(/private/i);
	});

	it('tells a signed-in visitor the model is not available, with no sign-in', () => {
		const miss = sharedCreationMiss('in', loc);
		expect(miss.signIn).toBeNull();
		expect(miss.message).toMatch(/isn't available/);
	});

	it('does not guess when the account state is unknown', () => {
		expect(sharedCreationMiss('unknown', loc).signIn).toBeNull();
	});

	it('never sends sign-in somewhere off the site', () => {
		const miss = sharedCreationMiss('out', { pathname: '//evil.example', search: '', hash: '' });
		expect(new URL(miss.signIn.href, 'https://three.ws').searchParams.get('next')).toBe('/forge');
	});

	it('writes no dashes the house style bans', () => {
		for (const state of ['out', 'in']) {
			const miss = sharedCreationMiss(state, loc);
			expect(`${miss.title} ${miss.message}`).not.toMatch(/[\u2013\u2014]/);
		}
	});
});
