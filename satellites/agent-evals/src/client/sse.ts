/** The `data:` payloads of a server-sent event stream, parsed as JSON objects, as they arrive. */
export async function* serverSentEvents(
	stream: ReadableStream<Uint8Array>,
): AsyncGenerator<Record<string, unknown>> {
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	try {
		for (;;) {
			const { done, value } = await reader.read();
			buffer += decoder.decode(value, { stream: !done });
			let split = /\r?\n\r?\n/.exec(buffer);
			while (split) {
				const event = parseBlock(buffer.slice(0, split.index));
				buffer = buffer.slice(split.index + split[0].length);
				if (event) yield event;
				split = /\r?\n\r?\n/.exec(buffer);
			}
			if (done) break;
		}
		const last = parseBlock(buffer);
		if (last) yield last;
	} finally {
		reader.releaseLock();
	}
}

function parseBlock(block: string): Record<string, unknown> | null {
	const data = block
		.split(/\r?\n/)
		.filter((line) => line.startsWith('data:'))
		.map((line) => line.slice(5).replace(/^ /, ''))
		.join('\n');
	if (data === '') return null;
	try {
		const value: unknown = JSON.parse(data);
		return typeof value === 'object' && value !== null && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}
