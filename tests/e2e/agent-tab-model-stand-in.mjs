// Loaded into server/index.mjs with --import by scripts/agent-tab-demo-e2e.mjs
// only. The /agent-tab browser test checks money, not prose, and a test box has
// no model key, so this answers the one OpenRouter chat call the demo agent
// makes with a short streamed reply and FIXED token usage. Everything else in
// the request path stays real: /api/chat, the billing hook pricing that usage
// at the model's list price, the tab charge, the escrow payouts on a Base
// Sepolia fork. Every other fetch the server makes passes through untouched.
// On three.ws the agent's real model answers instead.

export const STAND_IN_USAGE = Object.freeze({ prompt_tokens: 1200, completion_tokens: 80 });
const OPENROUTER_CHAT = 'https://openrouter.ai/api/v1/chat/completions';

const realFetch = globalThis.fetch;
let turn = 0;

globalThis.fetch = async (input, init) => {
	const url = typeof input === 'string' ? input : input?.url;
	if (url !== OPENROUTER_CHAT) return realFetch(input, init);
	turn += 1;
	const body = JSON.parse(init?.body || '{}');
	const words = `Reply ${turn} from the e2e stand-in for ${body.model}. Your tab pays for this one.`.split(' ');
	const enc = new TextEncoder();
	const frame = (obj) => enc.encode(`data: ${JSON.stringify(obj)}\n\n`);
	const stream = new ReadableStream({
		start(controller) {
			for (const [i, w] of words.entries()) {
				controller.enqueue(frame({ id: `stand-in-${turn}`, object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: { content: i ? ` ${w}` : w } }] }));
			}
			controller.enqueue(frame({ id: `stand-in-${turn}`, object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: STAND_IN_USAGE }));
			controller.enqueue(enc.encode('data: [DONE]\n\n'));
			controller.close();
		},
	});
	return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
};
