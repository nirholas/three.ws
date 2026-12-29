import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { PerRowResult } from '../../src/core/types.ts';
import {
	cancelRun,
	fetchAgents,
	followRun,
	startRun,
	type AgentOption,
	type RunSettings,
	type RunSnapshot,
} from './api.ts';

interface LoadedFile {
	name: string;
	text: string;
}

const ms = (value: number | undefined): string =>
	value === undefined ? 'n/a' : `${String(Math.round(value))} ms`;

export function App() {
	const [agents, setAgents] = useState<AgentOption[] | null>(null);
	const [agentsError, setAgentsError] = useState<string | null>(null);
	const [files, setFiles] = useState<LoadedFile[]>([]);
	const [settings, setSettings] = useState<RunSettings>({
		agentId: '',
		concurrency: 4,
		judgeEnabled: false,
		speakReplies: false,
	});
	const [runId, setRunId] = useState<string | null>(null);
	const [run, setRun] = useState<RunSnapshot | null>(null);
	const [startError, setStartError] = useState<string | null>(null);
	const [starting, setStarting] = useState(false);
	const stop = useRef<(() => void) | null>(null);

	const loadAgents = useCallback(() => {
		fetchAgents().then(
			(list) => {
				setAgents(list);
				setSettings((s) => ({ ...s, agentId: s.agentId || (list[0]?.id ?? '') }));
			},
			(err: unknown) => {
				setAgentsError(err instanceof Error ? err.message : String(err));
			},
		);
	}, []);

	useEffect(() => {
		loadAgents();
		return () => stop.current?.();
	}, [loadAgents]);

	const retryAgents = (): void => {
		setAgents(null);
		setAgentsError(null);
		loadAgents();
	};

	const onFiles = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
		const picked = Array.from(event.target.files ?? []);
		setFiles(
			await Promise.all(picked.map(async (file) => ({ name: file.name, text: await file.text() }))),
		);
	};

	const onStart = (): void => {
		setStartError(null);
		setStarting(true);
		stop.current?.();
		startRun(files, settings).then(
			({ id, total }) => {
				setRunId(id);
				setRun({ status: 'running', total, rows: [] });
				stop.current = followRun(id, setRun);
				setStarting(false);
			},
			(err: unknown) => {
				setStartError(err instanceof Error ? err.message : String(err));
				setStarting(false);
			},
		);
	};

	const running = run?.status === 'running';
	const canStart = !starting && !running && files.length > 0 && settings.agentId !== '';

	return (
		<main>
			<header>
				<h1>Agent Evals</h1>
				<p className="muted">
					Run scenarios against a live three.ws agent and read the latency and the failures.
				</p>
			</header>

			<section aria-labelledby="setup">
				<h2 id="setup">Setup</h2>
				{agentsError ? (
					<div role="alert" className="notice error">
						<p>Could not load your agents: {agentsError}</p>
						<button type="button" onClick={retryAgents}>
							Try again
						</button>
					</div>
				) : agents === null ? (
					<div className="skeleton" aria-busy="true" aria-label="Loading agents" />
				) : agents.length === 0 ? (
					<p className="notice">
						This API key has no agents yet. Create one at three.ws, then reload this page.
					</p>
				) : (
					<div className="grid">
						<label>
							Agent under test
							<select
								value={settings.agentId}
								onChange={(e) => {
									setSettings({ ...settings, agentId: e.target.value });
								}}
							>
								{agents.map((agent) => (
									<option key={agent.id} value={agent.id}>
										{agent.name}
									</option>
								))}
							</select>
						</label>
						<label>
							Scenario files (JSON or CSV)
							<input type="file" multiple accept=".json,.csv" onChange={(e) => void onFiles(e)} />
						</label>
						<label>
							Sessions at once
							<input
								type="number"
								min={1}
								max={16}
								value={settings.concurrency}
								onChange={(e) => {
									setSettings({ ...settings, concurrency: Number(e.target.value) || 1 });
								}}
							/>
						</label>
						<div className="checks">
							<label className="inline">
								<input
									type="checkbox"
									checked={settings.judgeEnabled}
									onChange={(e) => {
										setSettings({ ...settings, judgeEnabled: e.target.checked });
									}}
								/>
								Grade replies with an LLM judge
							</label>
							<label className="inline">
								<input
									type="checkbox"
									checked={settings.speakReplies}
									onChange={(e) => {
										setSettings({ ...settings, speakReplies: e.target.checked });
									}}
								/>
								Also speak each reply and time it
							</label>
						</div>
					</div>
				)}
				{files.length === 0 && agents && agents.length > 0 ? (
					<p className="muted">
						Pick one or more scenario files to begin. Examples live in examples/scenarios.
					</p>
				) : (
					<ul className="files">
						{files.map((file) => (
							<li key={file.name}>{file.name}</li>
						))}
					</ul>
				)}
				<div className="actions">
					<button type="button" className="primary" disabled={!canStart} onClick={onStart}>
						{starting ? 'Starting' : 'Run evals'}
					</button>
					{running && runId ? (
						<button type="button" onClick={() => void cancelRun(runId)}>
							Cancel run
						</button>
					) : null}
				</div>
				{startError ? (
					<p role="alert" className="notice error">
						{startError}
					</p>
				) : null}
			</section>

			{run ? <Results run={run} /> : null}
		</main>
	);
}

function Results({ run }: { run: RunSnapshot }) {
	const passed = run.rows.filter((row) => row.failure_reason === 'pass').length;
	const report = run.report;
	return (
		<section aria-labelledby="results" aria-live="polite">
			<h2 id="results">Results</h2>
			<p className="muted">
				{run.status === 'running'
					? `Running: ${String(run.rows.length)} of ${String(run.total)} turns done`
					: run.status === 'failed'
						? 'The run failed'
						: run.status === 'canceled'
							? 'Canceled: this is a partial report'
							: 'Finished'}
			</p>
			{run.error ? (
				<p role="alert" className="notice error">
					{run.error}
				</p>
			) : null}
			<progress value={run.rows.length} max={Math.max(run.total, 1)} aria-label="Run progress" />
			<div className="cards">
				<Card
					label="Pass rate"
					value={
						run.rows.length === 0 ? 'n/a' : `${((passed / run.rows.length) * 100).toFixed(0)}%`
					}
				/>
				<Card label="Passed" value={`${String(passed)} of ${String(run.rows.length)}`} />
				{report
					? Object.entries(report.summary.latency_by_bucket).map(([bucket, stats]) => (
							<Card
								key={bucket}
								label={`${bucket} p95 total`}
								value={ms(stats.total.p95)}
								note={
									stats.sla_pass === null ? undefined : stats.sla_pass ? 'within SLA' : 'over SLA'
								}
								bad={stats.sla_pass === false}
							/>
						))
					: null}
				{report?.summary.judge_mean_scores ? (
					<Card
						label="Judge mean"
						value={`${report.summary.judge_mean_scores.overall.toFixed(2)} / 5`}
					/>
				) : null}
			</div>
			{report && Object.keys(report.summary.failures_by_reason).length > 0 ? (
				<p>
					Failures:{' '}
					{Object.entries(report.summary.failures_by_reason)
						.map(([reason, count]) => `${reason} (${String(count)})`)
						.join(', ')}
				</p>
			) : null}
			{run.rows.length === 0 && run.status === 'running' ? (
				<div className="skeleton" aria-busy="true" aria-label="Waiting for the first turn" />
			) : (
				<table>
					<thead>
						<tr>
							<th scope="col">Turn</th>
							<th scope="col">Input</th>
							<th scope="col">Result</th>
							<th scope="col">First chunk</th>
							<th scope="col">Total</th>
							<th scope="col">Reply</th>
						</tr>
					</thead>
					<tbody>
						{run.rows.map((row) => (
							<RowLine key={row.test_id} row={row} />
						))}
					</tbody>
				</table>
			)}
			{report ? (
				<button
					type="button"
					onClick={() => {
						const url = URL.createObjectURL(
							new Blob([JSON.stringify(report, null, '\t')], { type: 'application/json' }),
						);
						const link = document.createElement('a');
						link.href = url;
						link.download = `${report.run_metadata.run_id}.json`;
						link.click();
						URL.revokeObjectURL(url);
					}}
				>
					Download report JSON
				</button>
			) : null}
		</section>
	);
}

function Card({
	label,
	value,
	note,
	bad,
}: {
	label: string;
	value: string;
	note?: string | undefined;
	bad?: boolean;
}) {
	return (
		<div className={bad ? 'card bad' : 'card'}>
			<span className="muted">{label}</span>
			<strong>{value}</strong>
			{note ? <span className="muted">{note}</span> : null}
		</div>
	);
}

function RowLine({ row }: { row: PerRowResult }) {
	const ok = row.failure_reason === 'pass';
	return (
		<tr className={ok ? undefined : 'fail'}>
			<td>
				<code>{row.test_id}</code>
			</td>
			<td>{row.input_kind}</td>
			<td>{ok ? 'pass' : row.failure_reason}</td>
			<td>{ms(row.latency.ttfc_ms)}</td>
			<td>{ms(row.latency.total_ms)}</td>
			<td className="reply">
				{row.error ? row.error.message : row.observed.reply_text || '(no words)'}
				{row.observed.actions.length > 0 ? (
					<span className="muted"> [{row.observed.actions.map((a) => a.type).join(', ')}]</span>
				) : null}
			</td>
		</tr>
	);
}
