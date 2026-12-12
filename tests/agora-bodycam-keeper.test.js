// The Agora worker's bodycam keeper (workers/agora-citizens/bodycam.js): it
// films the engine's own store writes into one sealed chain per agent, records
// who each agent could see, never breaks the loop, and resyncs instead of
// forking when it loses a race. The mind must be wired on top of it so the
// keeper sees reflections and plans.
import { describe, it, expect } from 'vitest';
import { BodycamKeeper } from '../workers/agora-citizens/bodycam.js';
import { MindKeeper } from '../workers/agora-citizens/mind.js';
import { agentGenesis, verifyFrames } from '../api/_lib/agent-bodycam.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

function memoryStore() {
	const frames = new Map(); // citizenId → rows
	const calls = [];
	let nextActivity = 1;
	return {
		frames,
		calls,
		failNextAppend: false,
		async setStatus(id, status, pos) {
			calls.push(['setStatus', id, status, pos]);
		},
		async updateCitizen(id, patch) {
			calls.push(['updateCitizen', id, patch]);
		},
		async appendActivity(a) {
			calls.push(['appendActivity', a.citizenId, a.kind]);
			return a.duplicate ? null : nextActivity++;
		},
		async saveMind(id, mind) {
			calls.push(['saveMind', id, mind]);
		},
		async bodycamTip(id) {
			const rows = frames.get(id) || [];
			const last = rows[rows.length - 1];
			return last ? { seq: last.seq, head: last.head } : null;
		},
		async appendBodycamFrame(f) {
			if (this.failNextAppend) {
				this.failNextAppend = false;
				throw new Error('neon: connection reset');
			}
			const rows = frames.get(f.citizenId) || [];
			if (rows.some((r) => r.seq === f.seq)) return false;
			rows.push({ seq: f.seq, kind: f.kind, frame: JSON.parse(JSON.stringify(f.frame)), sha256: f.sha256, head: f.head });
			frames.set(f.citizenId, rows);
			return true;
		},
	};
}

function fleet(store, opts = {}) {
	let t = Date.parse('2026-12-11T20:00:00Z');
	const keeper = new BodycamKeeper({ store, cluster: 'devnet', now: () => (t += 1000), ...opts });
	const wrapped = keeper.wrapStore(store);
	keeper.track({ id: A, name: 'Aria', profession: 'sculptor', home: { x: 0, z: 0 } });
	keeper.track({ id: B, name: 'Sol', profession: 'scribe', home: { x: 0, z: 6 } });
	keeper.track({ id: C, name: 'Echo', profession: 'crier', home: { x: 0, z: -6 } });
	return { keeper, wrapped };
}

describe('BodycamKeeper', () => {
	it('films status, moves and actions into one verifiable chain per agent', async () => {
		const store = memoryStore();
		const { keeper, wrapped } = fleet(store);
		await wrapped.setStatus(A, 'seeking', { x: 0, z: 2 });
		await wrapped.updateCitizen(A, { posX: 0, posZ: 4 });
		await wrapped.updateCitizen(A, { posX: 0.1, posZ: 4.1 }); // drift: no frame
		await wrapped.appendActivity({
			citizenId: A,
			kind: 'claimed_task',
			narrative: 'Aria claimed a Sculptor task.',
			worldX: 0,
			worldZ: 4.5,
			txSignature: '5sig',
			taskId: 't1',
			counterpartyCitizenId: B,
		});
		await keeper.flush();

		// The real writes all went through, untouched.
		expect(store.calls.map((c) => c[0])).toEqual(['setStatus', 'updateCitizen', 'updateCitizen', 'appendActivity']);

		const rows = store.frames.get(A);
		expect(rows.map((r) => r.kind)).toEqual(['joined', 'status', 'moved', 'did']);
		expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4]);
		expect(await verifyFrames(await agentGenesis(A), rows)).toEqual({ ok: true, verified: 4 });

		const did = rows[3].frame;
		expect(did.text).toBe('Aria claimed a Sculptor task.');
		expect(did.detail).toMatchObject({ action: 'claimed_task', txSignature: '5sig', cluster: 'devnet', counterparty: 'Sol', taskId: 't1' });
		// Walking toward +Z: Sol (ahead, at z=6) is in view, Echo (behind) is not.
		expect(did.sees.map((s) => s.name)).toEqual(['Sol']);
	});

	it('does not film a duplicate activity twice', async () => {
		const store = memoryStore();
		const { keeper, wrapped } = fleet(store);
		await wrapped.appendActivity({ citizenId: A, kind: 'earned', narrative: 'x', duplicate: true });
		await keeper.flush();
		expect(store.frames.get(A).map((r) => r.kind)).toEqual(['joined']);
	});

	it('picks up the chain where the last run left off', async () => {
		const store = memoryStore();
		const first = fleet(store);
		await first.wrapped.setStatus(A, 'busy', null);
		await first.keeper.flush();
		const second = fleet(store); // a restarted worker
		await second.wrapped.setStatus(A, 'idle', null);
		await second.keeper.flush();
		const rows = store.frames.get(A);
		expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4]);
		expect((await verifyFrames(await agentGenesis(A), rows)).ok).toBe(true);
	});

	it('a failed write never reaches the engine and the chain stays intact', async () => {
		const store = memoryStore();
		const { keeper, wrapped } = fleet(store);
		await keeper.flush();
		store.failNextAppend = true;
		await expect(wrapped.setStatus(A, 'busy', null)).resolves.toBeUndefined();
		await wrapped.setStatus(A, 'idle', null);
		await keeper.flush();
		expect(keeper.failed).toBe(1);
		const rows = store.frames.get(A);
		expect(rows.map((r) => [r.seq, r.kind, r.frame.status])).toEqual([
			[1, 'joined', undefined],
			[2, 'status', 'idle'],
		]);
		expect((await verifyFrames(await agentGenesis(A), rows)).ok).toBe(true);
	});

	it('resyncs instead of forking when another writer took the seq', async () => {
		const store = memoryStore();
		const one = fleet(store);
		await one.keeper.flush();
		const two = fleet(store);
		await two.keeper.flush(); // two read the tip and wrote seq 2 ('joined')
		await one.wrapped.setStatus(A, 'busy', null); // one still thinks the tip is seq 1
		await one.keeper.flush();
		await one.wrapped.setStatus(A, 'idle', null);
		await one.keeper.flush();
		const rows = store.frames.get(A);
		expect(rows.map((r) => r.seq)).toEqual([1, 2, 3]);
		expect((await verifyFrames(await agentGenesis(A), rows)).ok).toBe(true);
	});

	it('films reflections and plans when the mind is wired on top', async () => {
		const store = memoryStore();
		const { keeper, wrapped } = fleet(store);
		// The model answers in the mind's format: { text } holding a JSON array of strings.
		const replies = ['["Losing stake keeps happening; I should verify before I claim."]', '["Post a verification bounty", "Re-check Sol\'s last proof"]'];
		const mind = new MindKeeper({ store: wrapped, llm: async () => ({ text: replies.shift() }), minGapMs: 0 });
		mind.register({ id: A, name: 'Aria', profession: 'sculptor' });
		const mindStore = mind.wrapStore(wrapped);
		// Slashes are high-importance memories: six cross the reflection threshold.
		for (let i = 0; i < 6; i++) {
			await mindStore.appendActivity({ citizenId: A, kind: 'slashed', narrative: `Aria lost stake ${i}.`, txSignature: `s${i}` });
		}
		expect(await mind.tick()).toBe(1);
		await keeper.flush();
		const rows = store.frames.get(A);
		expect(rows.filter((r) => r.kind === 'did')).toHaveLength(6);
		const thought = rows.find((r) => r.kind === 'thought');
		expect(thought.frame.text).toMatch(/verify before I claim/);
		const planned = rows.find((r) => r.kind === 'planned');
		expect(planned.frame.detail.steps).toEqual(['Post a verification bounty', "Re-check Sol's last proof"]);
		expect(planned.frame.text).toBe("1. Post a verification bounty 2. Re-check Sol's last proof");
		expect((await verifyFrames(await agentGenesis(A), rows)).ok).toBe(true);
	});

	it('ignores citizens it is not tracking (humans)', async () => {
		const store = memoryStore();
		const { keeper, wrapped } = fleet(store);
		await wrapped.setStatus('44444444-4444-4444-8444-444444444444', 'busy', { x: 1, z: 1 });
		await keeper.flush();
		expect(store.frames.has('44444444-4444-4444-8444-444444444444')).toBe(false);
	});
});
