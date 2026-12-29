/**
 * @three-ws/agent-sdk — minimal chat + embed SDK for the three.ws agent fabric.
 *
 * Defaults point at https://three.ws. Override via the `baseUrl` option on
 * the constructor (or via the `THREE_WS_BASE_URL` env var for Node consumers).
 */

export interface AgentOptions {
	/** API base URL. Defaults to https://three.ws or the THREE_WS_BASE_URL env. */
	baseUrl?: string;
}

const DEFAULT_BASE_URL = 'https://three.ws';

function resolveBaseUrl(opts?: AgentOptions): string {
	if (opts?.baseUrl) return stripTrailingSlash(opts.baseUrl);
	if (typeof process !== 'undefined' && process.env?.THREE_WS_BASE_URL) {
		return stripTrailingSlash(process.env.THREE_WS_BASE_URL);
	}
	return DEFAULT_BASE_URL;
}

function stripTrailingSlash(s: string): string {
	return s.endsWith('/') ? s.slice(0, -1) : s;
}

export class Agent {
	private apiKey: string;
	private agentId: string;
	private baseUrl: string;

	constructor(apiKey: string, agentId: string, options?: AgentOptions) {
		this.apiKey = apiKey;
		this.agentId = agentId;
		this.baseUrl = resolveBaseUrl(options);
	}

	async chat(
		message: string,
		history: { role: 'user' | 'assistant'; content: string }[] = [],
	): Promise<AsyncIterable<any>> {
		const response = await fetch(`${this.baseUrl}/api/chat`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: `Bearer ${this.apiKey}`,
			},
			body: JSON.stringify({
				agentId: this.agentId,
				message,
				history,
			}),
		});

		if (!response.ok) {
			const errorText = await response.text();
			throw new Error(`Chat API request failed: ${response.status} ${errorText}`);
		}

		if (!response.body) {
			throw new Error('No response body from chat API');
		}

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';

		return {
			[Symbol.asyncIterator]: () => ({
				async next() {
					while (true) {
						// One read can hold several events, so hand out every
						// complete line in the buffer before reading again.
						let newline: number;
						while ((newline = buffer.indexOf('\n')) !== -1) {
							const line = buffer.slice(0, newline);
							buffer = buffer.slice(newline + 1);
							if (!line.startsWith('data: ')) continue;
							try {
								return { value: JSON.parse(line.slice(6)), done: false };
							} catch (err) {
								// Mid-stream parse error — log and continue to the
								// next line rather than silently swallowing the
								// failure.
								console.warn(
									'[3d-agent/sdk] skipped malformed SSE chunk',
									(err as Error)?.message,
								);
							}
						}

						const { done, value } = await reader.read();
						if (!done) {
							buffer += decoder.decode(value, { stream: true });
							continue;
						}

						// Final fragment — server-sent-events streams sometimes
						// terminate mid-buffer if the connection closes between
						// events. We surface the parse error so consumers can
						// log it instead of silently dropping the last chunk.
						const rest = buffer.startsWith('data: ') ? buffer.slice(6) : buffer;
						buffer = '';
						if (rest.length > 0) {
							try {
								return { value: JSON.parse(rest), done: false };
							} catch (err) {
								console.warn(
									'[3d-agent/sdk] dropped trailing chat fragment',
									(err as Error)?.message,
								);
							}
						}
						return { done: true, value: undefined };
					}
				},
			}),
		};
	}

	embed(element: HTMLElement) {
		const iframe = document.createElement('iframe');
		iframe.src = `${this.baseUrl}/agent/${this.agentId}/embed`;
		iframe.width = '100%';
		iframe.height = '100%';
		iframe.style.border = 'none';
		element.appendChild(iframe);
	}
}

export function createAgent(apiKey: string, agentId: string, options?: AgentOptions): Agent {
	return new Agent(apiKey, agentId, options);
}
