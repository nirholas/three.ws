// xAI Responses API reply body for POST /v1/responses, shaped exactly like the
// "Create new response" response example in the xAI REST reference, read
// 2026-12-19 at https://docs.x.ai/docs/api-reference (served from
// docs.grok.com). Every key, its order and every value are the documented ones;
// the only field a caller fills is the output_text `text`, which carries the
// model's answer (for a structured-output request, the JSON string the schema
// constrained). The docs publish no error body for a bad key; the live 401
// recorded for this order is quoted in docs/scene-studio.md.

export function responsesCreateExample(text) {
	return {
		created_at: 1754475266,
		id: 'ad5663da-63e6-86c6-e0be-ff15effa8357',
		max_output_tokens: null,
		model: 'latest',
		object: 'response',
		output: [
			{
				content: [{ type: 'output_text', text, logprobs: null, annotations: [] }],
				id: 'msg_ad5663da-63e6-86c6-e0be-ff15effa8357',
				role: 'assistant',
				type: 'message',
				status: 'completed',
			},
		],
		parallel_tool_calls: true,
		previous_response_id: null,
		reasoning: null,
		temperature: null,
		text: { format: { type: 'text' } },
		tool_choice: 'auto',
		tools: [],
		top_p: null,
		usage: {
			input_tokens: 32,
			input_tokens_details: { cached_tokens: 8 },
			output_tokens: 9,
			output_tokens_details: { reasoning_tokens: 110 },
			total_tokens: 151,
			num_sources_used: 0,
			num_server_side_tools_used: 0,
		},
		user: null,
		incomplete_details: null,
		status: 'completed',
		store: true,
	};
}
