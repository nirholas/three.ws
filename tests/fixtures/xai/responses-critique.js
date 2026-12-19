// xAI Responses API bodies for the model critique (api/_lib/model-critique.js).
//
// RESPONSES_DOC_EXAMPLE
//   Copied verbatim on 2026-12-19 from
//   https://docs.grok.com/developers/rest-api-reference/inference/responses.md
//   ("Create new response", "Response example"). docs.x.ai now redirects there.
//   Do not edit it: it is what the API documents.
//
// critiqueResponse, given a critique object:
//   The same documented envelope with only the output_text string replaced by
//   a structured-output answer, which is how a `text.format: json_schema`
//   request answers per
//   https://docs.grok.com/developers/model-capabilities/text/structured-outputs.md
//   ("the response is guaranteed to match your schema"; the JS example reads it
//   from response.output_text). The request side (input_image parts with a data
//   URL and `detail`) follows
//   https://docs.grok.com/developers/model-capabilities/images/understanding.md
//
// LIVE_* are real answers from POST https://api.x.ai/v1/responses on
// 2026-12-19, sent the documented body with no credentials and with a dummy
// bearer, kept with their HTTP status.

export const RESPONSES_DOC_EXAMPLE = `{
  "created_at": 1754475266,
  "id": "ad5663da-63e6-86c6-e0be-ff15effa8357",
  "max_output_tokens": null,
  "model": "latest",
  "object": "response",
  "output": [
    {
      "content": [
        {
          "type": "output_text",
          "text": "101 multiplied by 3 is 303.",
          "logprobs": null,
          "annotations": []
        }
      ],
      "id": "msg_ad5663da-63e6-86c6-e0be-ff15effa8357",
      "role": "assistant",
      "type": "message",
      "status": "completed"
    }
  ],
  "parallel_tool_calls": true,
  "previous_response_id": null,
  "reasoning": null,
  "temperature": null,
  "text": {
    "format": {
      "type": "text"
    }
  },
  "tool_choice": "auto",
  "tools": [],
  "top_p": null,
  "usage": {
    "input_tokens": 32,
    "input_tokens_details": {
      "cached_tokens": 8
    },
    "output_tokens": 9,
    "output_tokens_details": {
      "reasoning_tokens": 110
    },
    "total_tokens": 151,
    "num_sources_used": 0,
    "num_server_side_tools_used": 0
  },
  "user": null,
  "incomplete_details": null,
  "status": "completed",
  "store": true
}`;

/** The documented envelope answering with `answer` (an object, serialised) as its output_text. */
export function critiqueResponse(answer) {
	const body = JSON.parse(RESPONSES_DOC_EXAMPLE);
	body.output[0].content[0].text = typeof answer === 'string' ? answer : JSON.stringify(answer);
	body.text.format = { type: 'json_schema', name: 'model_critique', strict: true };
	return body;
}

export const LIVE_NO_CREDENTIALS = {
	status: 401,
	body: '{"code":"unauthenticated:no-credentials","error":"No credentials presented."}',
};

export const LIVE_DUMMY_BEARER = {
	status: 400,
	body: '{"code":"invalid-argument","error":"Incorrect API key provided. You can obtain an API key from https://console.x.ai."}',
};
