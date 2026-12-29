// AnthropicProvider with a paying fetch (pay per reply, src/embed-pay-reply.js):
// the call goes through the injected fetch to the reply route, and a whole JSON
// answer (the reply route does not stream) reaches the runtime in the same
// shape a streamed one does.

import { describe, it, expect, vi } from 'vitest';
import { AnthropicProvider } from '../src/runtime/providers.js';

const REPLY_URL = 'https://three.ws/api/agents/agent-1/reply';

function jsonResponse(body) {
	return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('AnthropicProvider fetchImpl', () => {
	it('sends through the injected fetch and normalizes a whole JSON answer', async () => {
		const paid = vi.fn(async () =>
			jsonResponse({
				type: 'message',
				role: 'assistant',
				content: [
					{ type: 'text', text: 'Hello from a paid reply.' },
					{ type: 'tool_use', id: 'tu_1', name: 'wave', input: { times: 2 } },
				],
				stop_reason: 'tool_use',
				payment: { price_usd: 0.002 },
			}),
		);
		const provider = new AnthropicProvider({ proxyURL: REPLY_URL, fetchImpl: paid });
		const chunks = [];
		const out = await provider.complete({
			system: 'You are helpful.',
			messages: [{ role: 'user', content: 'hi' }],
			onChunk: (t) => chunks.push(t),
		});

		expect(paid).toHaveBeenCalledTimes(1);
		const [url, init] = paid.mock.calls[0];
		expect(url).toBe(REPLY_URL);
		expect(init.method).toBe('POST');
		expect(JSON.parse(init.body).messages).toEqual([{ role: 'user', content: 'hi' }]);
		expect(out).toEqual({
			text: 'Hello from a paid reply.',
			toolCalls: [{ id: 'tu_1', name: 'wave', input: { times: 2 } }],
			thinking: '',
			stopReason: 'tool_use',
		});
		expect(chunks).toEqual(['Hello from a paid reply.']);
	});

	it('raises the paying fetch error instead of answering', async () => {
		const err = Object.assign(new Error('Your wallet did not sign the reply.'), { code: 'pay_per_reply' });
		const provider = new AnthropicProvider({ proxyURL: REPLY_URL, fetchImpl: async () => Promise.reject(err) });
		await expect(provider.complete({ system: '', messages: [{ role: 'user', content: 'hi' }] })).rejects.toBe(err);
	});

	it('keeps the global fetch when no fetchImpl is given', () => {
		const provider = new AnthropicProvider({ proxyURL: REPLY_URL });
		expect(provider.fetchImpl).toBeNull();
	});
});
