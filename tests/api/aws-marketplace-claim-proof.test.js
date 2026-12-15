// Who may claim an unclaimed AWS Marketplace subscription?
//
// register.js redirects the buyer to /aws-marketplace/welcome?customer=<row id>.
// link.js and issue-key.js used to bind an unclaimed row to ANY signed-in
// account that presented that id, so whoever saw the welcome URL first (browser
// history on a shared machine, a screenshot, a page-view record of the URL)
// could take the subscription and mint an API key metered to the buyer's AWS
// bill. Claiming now also needs the HttpOnly claim cookie that register.js
// sets in the buyer's own browser (api/_lib/aws-marketplace-claim.js).

import { describe, it, expect, beforeEach, vi } from 'vitest';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-claim-proof';

const findMock = vi.fn();
const claimMock = vi.fn();
const upsertMock = vi.fn();
vi.mock('../../api/_lib/aws-marketplace-store.js', () => ({
	findCustomerByHandle: (...a) => findMock(...a),
	claimCustomerForUser: (...a) => claimMock(...a),
	upsertResolvedCustomer: (...a) => upsertMock(...a),
}));

const getSessionUserMock = vi.fn();
vi.mock('../../api/_lib/auth.js', async (importOriginal) => {
	const actual = await importOriginal();
	return { ...actual, getSessionUser: (...a) => getSessionUserMock(...a) };
});

vi.mock('../../api/_lib/aws-marketplace.js', () => ({
	resolveCustomer: vi.fn(async () => ({
		licenseArn: 'arn:aws:license-manager::000000000000:license:THREEsynthetic',
		customerAWSAccountId: '000000000000',
		customerIdentifier: 'THREEsynthetic-cust',
		productCode: 'THREEsynthetic-product',
	})),
	awsMarketplaceConfigured: () => true,
	customerEntitlement: vi.fn(async () => ({ configured: true, entitled: true })),
}));

const issueMock = vi.fn();
vi.mock('../../api/_lib/aws-marketplace-bridge.js', () => ({
	issueSubscriptionForCustomer: (...a) => issueMock(...a),
}));

vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: new Proxy({}, { get: () => async () => ({ success: true }) }),
	clientIp: () => '203.0.113.7',
}));

const { default: link } = await import('../../api/aws-marketplace/link.js');
const { default: issueKey } = await import('../../api/aws-marketplace/issue-key.js');
const { default: register } = await import('../../api/aws-marketplace/register.js');

const CLAIM_COOKIE = 'twx_awsmp_claim';
const ROW = '11111111-1111-4111-8111-111111111111';
const OTHER_ROW = '22222222-2222-4222-8222-222222222222';

function jsonReq(url, body, cookie) {
	const headers = { 'content-type': 'application/json', 'user-agent': 'vitest' };
	if (cookie) headers.cookie = cookie;
	return { method: 'POST', url, headers, rawBody: Buffer.from(JSON.stringify(body)), query: {} };
}
function makeRes() {
	const headers = {};
	let body = '';
	const res = {
		statusCode: 200,
		headersSent: false,
		writableEnded: false,
		setHeader: (k, v) => {
			headers[k.toLowerCase()] = v;
		},
		getHeader: (k) => headers[k.toLowerCase()],
		end: (c) => {
			body = c ?? '';
			res.writableEnded = true;
		},
		_get: () => ({ status: res.statusCode, headers, body: body && String(body).startsWith('{') ? JSON.parse(body) : body }),
	};
	return res;
}

// The cookie the buyer's browser holds after register.js ran for `rowId`.
async function registeredCookieFor(rowId) {
	getSessionUserMock.mockResolvedValueOnce(null);
	upsertMock.mockResolvedValueOnce({ id: rowId, user_id: null });
	const res = makeRes();
	await register(
		{
			method: 'POST',
			url: '/api/aws-marketplace/register',
			headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'vitest' },
			rawBody: Buffer.from('x-amzn-marketplace-token=tok&x-amzn-marketplace-offer-type='),
			query: {},
		},
		res,
	);
	const set = [].concat(res._get().headers['set-cookie'] || []);
	const mine = set.find((c) => String(c).startsWith(`${CLAIM_COOKIE}=`));
	return { res, setCookie: mine, cookie: mine ? mine.split(';')[0] : null };
}

beforeEach(() => {
	vi.clearAllMocks();
	getSessionUserMock.mockResolvedValue({ id: 'u-attacker' });
	findMock.mockResolvedValue({ id: ROW, user_id: null, subscription_status: 'active' });
	claimMock.mockImplementation(async (id, userId) => ({ id, user_id: userId, subscription_status: 'active' }));
	issueMock.mockResolvedValue({ subscriptionId: 's', keyPrefix: 'k', token: 't', rateLimitPerMinute: 1, alreadyIssued: false });
});

describe("claiming an unclaimed subscription needs the buyer's claim cookie", () => {
	it("register hands the buyer's browser an HttpOnly claim cookie for its row", async () => {
		const { res, setCookie } = await registeredCookieFor(ROW);
		expect(res._get().status).toBe(302);
		expect(setCookie).toBeTruthy();
		expect(setCookie).toMatch(/HttpOnly/);
		expect(setCookie).toMatch(/Secure/);
		expect(setCookie).toMatch(/SameSite=Lax/);
		expect(setCookie).toMatch(/Path=\/api\/aws-marketplace/);
	});

	it('link refuses a caller who only knows the row id', async () => {
		const res = makeRes();
		await link(jsonReq('/api/aws-marketplace/link', { customer: ROW }), res);
		expect(res._get().status).toBe(403);
		expect(res._get().body.error).toBe('claim_proof_required');
		expect(claimMock).not.toHaveBeenCalled();
	});

	it('issue-key refuses a caller who only knows the row id', async () => {
		const res = makeRes();
		await issueKey(jsonReq('/api/aws-marketplace/issue-key', { customer: ROW }), res);
		expect(res._get().status).toBe(403);
		expect(res._get().body.error).toBe('claim_proof_required');
		expect(claimMock).not.toHaveBeenCalled();
		expect(issueMock).not.toHaveBeenCalled();
	});

	it('a claim cookie for a different subscription does not count', async () => {
		const { cookie } = await registeredCookieFor(OTHER_ROW);
		const res = makeRes();
		await link(jsonReq('/api/aws-marketplace/link', { customer: ROW }, cookie), res);
		expect(res._get().status).toBe(403);
		expect(claimMock).not.toHaveBeenCalled();
	});

	it('a forged cookie value does not count', async () => {
		const res = makeRes();
		await link(jsonReq('/api/aws-marketplace/link', { customer: ROW }, `${CLAIM_COOKIE}=${ROW}.AAAA`), res);
		expect(res._get().status).toBe(403);
		expect(claimMock).not.toHaveBeenCalled();
	});

	it('link and issue-key work in the browser that registered', async () => {
		const { cookie } = await registeredCookieFor(ROW);
		getSessionUserMock.mockResolvedValue({ id: 'u-buyer' });
		const a = makeRes();
		await link(jsonReq('/api/aws-marketplace/link', { customer: ROW }, cookie), a);
		expect(a._get().status).toBe(200);
		expect(claimMock).toHaveBeenCalledWith(ROW, 'u-buyer');

		const b = makeRes();
		await issueKey(jsonReq('/api/aws-marketplace/issue-key', { customer: ROW }, `other=1; ${cookie}`), b);
		expect(b._get().status).toBe(200);
	});

	it('the owner of an already-linked row needs no cookie', async () => {
		getSessionUserMock.mockResolvedValue({ id: 'u-buyer' });
		findMock.mockResolvedValue({ id: ROW, user_id: 'u-buyer', subscription_status: 'active' });
		const res = makeRes();
		await issueKey(jsonReq('/api/aws-marketplace/issue-key', { customer: ROW }), res);
		expect(res._get().status).toBe(200);
	});
});
