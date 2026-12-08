// @vitest-environment jsdom
//
// The admin consent page's "Approve for my organisation" link. While the tenant
// field holds something that is neither a tenant id nor a domain, the link is
// disabled. It used to stay an <a href="#">, so a middle-click, "copy link" or a
// keyboard user still got a working link to the page itself, and the link audit
// flagged it as a stub href. A disabled link now has no target at all, and gets
// one back the moment the input is valid.
//
// The only stub is the network boundary: the config endpoint answers with a real
// shape (api/enterprise/admin-consent-config.js) for a synthetic app id.

import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../src/enterprise-admin-consent.css', () => ({}));

const CONFIG = {
	clientId: '00000000-0000-4000-8000-000000000001',
	redirectUri: 'https://three.ws/enterprise/admin-consent',
	scopes: ['openid', 'profile', 'email', 'offline_access', 'User.Read'],
};

async function mountPage() {
	document.body.innerHTML = '<div id="ac-live"></div><div id="ac-root" aria-busy="true"></div>';
	globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(CONFIG), { status: 200, headers: { 'content-type': 'application/json' } }));
	vi.resetModules();
	await import('../src/enterprise-admin-consent.js');
	await vi.waitFor(() => expect(document.getElementById('ac-go')).not.toBeNull());
	return {
		go: document.getElementById('ac-go'),
		input: document.getElementById('ac-tenant'),
		type(value) {
			this.input.value = value;
			this.input.dispatchEvent(new Event('input'));
		},
	};
}

describe('admin consent approve link', () => {
	beforeEach(() => {
		history.replaceState(null, '', '/enterprise/admin-consent');
	});

	it('links to Microsoft for an empty tenant (any work or school account)', async () => {
		const { go } = await mountPage();
		expect(go.getAttribute('aria-disabled')).toBe('false');
		expect(go.getAttribute('href')).toMatch(/^https:\/\/login\.microsoftonline\.com\/organizations\/v2\.0\/adminconsent\?/);
	});

	it('has no target at all while the tenant is invalid', async () => {
		const page = await mountPage();
		page.type('not a tenant');
		expect(page.go.getAttribute('aria-disabled')).toBe('true');
		expect(page.go.hasAttribute('href')).toBe(false);
	});

	it('gets its target back once the tenant is valid', async () => {
		const page = await mountPage();
		page.type('not a tenant');
		page.type('contoso.com');
		expect(page.go.getAttribute('aria-disabled')).toBe('false');
		expect(page.go.getAttribute('href')).toContain('/contoso.com/v2.0/adminconsent');
	});
});
