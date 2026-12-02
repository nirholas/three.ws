// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.tsx';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function answerAgents(status: number, body: unknown): void {
	vi.stubGlobal(
		'fetch',
		vi.fn(() =>
			Promise.resolve(
				new Response(JSON.stringify(body), {
					status,
					headers: { 'content-type': 'application/json' },
				}),
			),
		),
	);
}

describe('web UI', () => {
	it('tells the user what to do when the key has no agents', async () => {
		answerAgents(200, { agents: [] });
		render(<App />);
		expect(await screen.findByText(/no agents yet/i)).toBeTruthy();
	});

	it('shows why agents could not load and lets the user retry', async () => {
		answerAgents(502, { error: 'three.ws answered 401' });
		render(<App />);
		expect(await screen.findByRole('alert')).toHaveProperty(
			'textContent',
			expect.stringContaining('three.ws answered 401'),
		);
		answerAgents(200, { agents: [{ id: 'a1', name: 'Mira' }] });
		fireEvent.click(screen.getByRole('button', { name: /try again/i }));
		expect(await screen.findByRole('option', { name: 'Mira' })).toBeTruthy();
	});

	it('keeps Run disabled until a scenario file is chosen, then enables it', async () => {
		answerAgents(200, { agents: [{ id: 'a1', name: 'Mira' }] });
		render(<App />);
		const run = await screen.findByRole('button', { name: /run evals/i });
		expect(run).toHaveProperty('disabled', true);
		const input = screen.getByLabelText(/scenario files/i);
		const file = new File(['{}'], 'demo.json', { type: 'application/json' });
		Object.defineProperty(input, 'files', { value: [file] });
		fireEvent.change(input);
		await waitFor(() => {
			expect(screen.getByRole('button', { name: /run evals/i })).toHaveProperty('disabled', false);
		});
		expect(screen.getByText('demo.json')).toBeTruthy();
	});

	it('shows the server error when a run cannot start', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ agents: [{ id: 'a1', name: 'Mira' }] }), { status: 200 }),
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ error: 'bad.json: invalid scenario' }), { status: 422 }),
			);
		vi.stubGlobal('fetch', fetchMock);
		render(<App />);
		await screen.findByRole('option', { name: 'Mira' });
		const input = screen.getByLabelText(/scenario files/i);
		Object.defineProperty(input, 'files', { value: [new File(['{}'], 'bad.json')] });
		fireEvent.change(input);
		const run = await screen.findByRole('button', { name: /run evals/i });
		await waitFor(() => {
			expect(run).toHaveProperty('disabled', false);
		});
		fireEvent.click(run);
		expect(await screen.findByText(/invalid scenario/)).toBeTruthy();
	});
});
