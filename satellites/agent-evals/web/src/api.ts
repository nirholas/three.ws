import type { PerRowResult, ReportPayload } from '../../src/core/types.ts';

export interface AgentOption {
	id: string;
	name: string;
}

export interface RunSnapshot {
	status: 'running' | 'done' | 'canceled' | 'failed';
	total: number;
	rows: PerRowResult[];
	report?: ReportPayload;
	error?: string;
}

export interface RunSettings {
	agentId: string;
	concurrency: number;
	judgeEnabled: boolean;
	speakReplies: boolean;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(path, init);
	const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
	if (!response.ok) {
		const message =
			typeof body.error === 'string'
				? body.error
				: `the server answered ${String(response.status)}`;
		throw new Error(message);
	}
	return body as T;
}

export async function fetchAgents(): Promise<AgentOption[]> {
	return (await call<{ agents: AgentOption[] }>('/api/agents')).agents;
}

export async function startRun(
	scenarios: { name: string; text: string }[],
	settings: RunSettings,
): Promise<{ id: string; total: number }> {
	return call('/api/runs', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ scenarios, config: settings }),
	});
}

export async function cancelRun(id: string): Promise<void> {
	await call(`/api/runs/${id}/cancel`, { method: 'POST' });
}

/** Follows a run: a snapshot first, then each row as it finishes. Returns a function that stops listening. */
export function followRun(id: string, onUpdate: (snapshot: RunSnapshot) => void): () => void {
	const source = new EventSource(`/api/runs/${id}/stream`);
	let state: RunSnapshot = { status: 'running', total: 0, rows: [] };
	const push = (next: RunSnapshot): void => {
		state = next;
		onUpdate(state);
	};
	source.addEventListener('snapshot', (event) => {
		push(JSON.parse((event as MessageEvent<string>).data) as RunSnapshot);
	});
	source.addEventListener('row', (event) => {
		const { row } = JSON.parse((event as MessageEvent<string>).data) as { row: PerRowResult };
		push({ ...state, rows: [...state.rows, row] });
	});
	source.addEventListener('done', (event) => {
		const data = JSON.parse((event as MessageEvent<string>).data) as Pick<
			RunSnapshot,
			'status' | 'report'
		>;
		push({ ...state, ...data });
		source.close();
	});
	source.addEventListener('failed', (event) => {
		const data = JSON.parse((event as MessageEvent<string>).data) as { error: string };
		push({ ...state, status: 'failed', error: data.error });
		source.close();
	});
	source.onerror = () => {
		if (state.status === 'running')
			push({ ...state, status: 'failed', error: 'lost the connection to the eval server' });
		source.close();
	};
	return () => {
		source.close();
	};
}
