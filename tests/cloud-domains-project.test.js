import { describe, expect, it } from 'vitest';

import { domainsIdentity } from '../api/_lib/cloud-domains.js';

// Domain registrations, DNS zones, certificates and the domains service
// account all live in the project that registered them. The API itself can run
// in a different project (it moved to `three-ws` while the registrations stayed
// behind), so the domains project must be settable apart from the API's own.
describe('domainsIdentity', () => {
	it('uses DOMAINS_GCP_PROJECT over the project the API runs in', () => {
		const id = domainsIdentity({
			GOOGLE_CLOUD_PROJECT: 'three-ws',
			DOMAINS_GCP_PROJECT: 'aerial-vehicle-466722-p5',
		});
		expect(id.project).toBe('aerial-vehicle-466722-p5');
		expect(id.serviceAccount).toBe('three-ws-domains@aerial-vehicle-466722-p5.iam.gserviceaccount.com');
	});

	it('falls back to the API project when no domains project is set', () => {
		const id = domainsIdentity({ GOOGLE_CLOUD_PROJECT: 'three-ws' });
		expect(id.project).toBe('three-ws');
		expect(id.serviceAccount).toBe('three-ws-domains@three-ws.iam.gserviceaccount.com');
	});

	it('honours an explicit DOMAINS_SERVICE_ACCOUNT', () => {
		const id = domainsIdentity({
			DOMAINS_GCP_PROJECT: 'aerial-vehicle-466722-p5',
			DOMAINS_SERVICE_ACCOUNT: 'other@example.iam.gserviceaccount.com',
		});
		expect(id.serviceAccount).toBe('other@example.iam.gserviceaccount.com');
	});
});
