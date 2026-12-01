import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bazaar } from '../../api/_lib/x402/bazaar-client.js';

const FACILITATOR = 'https://facilitator.example';
const HTTP_URL = 'https://seller.example/report';

afterEach(() => vi.unstubAllGlobals());

describe('Bazaar facilitator compatibility', () => {
	it('retries without an unsupported type filter and reads the remaining unfiltered pages', async () => {
		const rows = [
			{ resource: 'https://seller.example/mcp', type: 'mcp' },
			{
				url: HTTP_URL,
				type: 'http',
				extensions: { bazaar: { info: { input: { type: 'http', method: 'POST' } } } },
			},
		];
		const fetch = vi.fn(async (requestUrl) => {
			const { searchParams } = new URL(requestUrl);
			if (searchParams.has('type')) {
				return Response.json({ error: 'unknown query parameter: type' }, { status: 400 });
			}
			const offset = Number(searchParams.get('offset'));
			return Response.json({
				items: rows.slice(offset, offset + 1),
				pagination: { total: rows.length },
			});
		});
		vi.stubGlobal('fetch', fetch);

		const { items, errors } = await new Bazaar({ facilitators: [FACILITATOR] }).list({
			type: 'http',
		});

		expect(errors).toEqual([]);
		expect(items).toMatchObject([{ resource: HTTP_URL, uniqueKey: HTTP_URL, method: 'POST' }]);
		expect(
			fetch.mock.calls.map(([url]) => Object.fromEntries(new URL(url).searchParams)),
		).toEqual([
			{ type: 'http', limit: '200', offset: '0' },
			{ limit: '200', offset: '0' },
			{ limit: '200', offset: '1' },
		]);
	});

	it('keeps a supported type filter and does not retry other facilitator errors', async () => {
		const failing = 'https://offline.example';
		const fetch = vi.fn(async (requestUrl) => {
			const { origin } = new URL(requestUrl);
			if (origin === failing)
				return Response.json({ error: 'invalid limit' }, { status: 400 });
			return Response.json([{ resource: HTTP_URL, type: 'http' }]);
		});
		vi.stubGlobal('fetch', fetch);

		const { items, errors } = await new Bazaar({ facilitators: [FACILITATOR, failing] }).list();

		expect(items).toMatchObject([{ resource: HTTP_URL }]);
		expect(errors).toEqual([
			{ facilitator: failing, error: expect.stringContaining('invalid limit') },
		]);
		expect(fetch.mock.calls.map(([url]) => new URL(url).searchParams.get('type'))).toEqual([
			'http',
			'http',
		]);
	});
});
