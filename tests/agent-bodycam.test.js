// Agent bodycam frames and their per-agent chain (api/_lib/agent-bodycam.js).
// The chain has to survive a Postgres jsonb round trip (keys reordered,
// undefined dropped) and still catch an edited or missing frame.
import { describe, it, expect } from 'vitest';
import {
	FRAME_KINDS,
	MAX_SEEN,
	agentGenesis,
	buildFrame,
	captionFor,
	cleanFrame,
	fieldOfView,
	headingBetween,
	placeName,
	sealFrame,
	verifyFrames,
} from '../api/_lib/agent-bodycam.js';

const CITIZEN = '3f0c2a52-6a1e-4c1f-9b3e-0d6c1d2a9e11';

// Reorder object keys recursively, as jsonb does on the way back out.
function jsonbRoundTrip(v) {
	const shuffle = (x) => {
		if (Array.isArray(x)) return x.map(shuffle);
		if (x && typeof x === 'object') {
			const out = {};
			for (const k of Object.keys(x).reverse()) out[k] = shuffle(x[k]);
			return out;
		}
		return x;
	};
	return shuffle(JSON.parse(JSON.stringify(v)));
}

async function tape(frames, citizenId = CITIZEN) {
	let head = await agentGenesis(citizenId);
	const genesis = head;
	const rows = [];
	for (let i = 0; i < frames.length; i++) {
		const sealed = await sealFrame(head, frames[i]);
		rows.push({ seq: i + 1, frame: frames[i], ...sealed });
		head = sealed.head;
	}
	return { genesis, rows };
}

describe('field of view', () => {
	const self = { id: 'me', x: 0, z: 0, yaw: 0 }; // facing +Z
	it('sees citizens ahead and within range, nearest first', () => {
		const seen = fieldOfView(self, [
			{ id: 'far', name: 'Far', x: 0, z: 20 },
			{ id: 'b', name: 'Bea', x: 1, z: 6 },
			{ id: 'a', name: 'Ari', x: 0, z: 3 },
			{ id: 'behind', name: 'Behind', x: 0, z: -3 },
			{ id: 'me', name: 'Me', x: 0, z: 0 },
		]);
		expect(seen.map((s) => s.id)).toEqual(['a', 'b']);
		expect(seen[0]).toMatchObject({ name: 'Ari', dist: 3, bearing: 0, x: 0, z: 3 });
		expect(seen[1].bearing).toBeGreaterThan(0); // +X is to the left when facing +Z
	});

	it('turns with the agent', () => {
		const facingX = { id: 'me', x: 0, z: 0, yaw: Math.PI / 2 };
		const seen = fieldOfView(facingX, [
			{ id: 'east', name: 'E', x: 5, z: 0 },
			{ id: 'north', name: 'N', x: 0, z: 5 },
		]);
		expect(seen.map((s) => s.id)).toEqual(['east']);
	});

	it(`keeps at most ${MAX_SEEN}`, () => {
		const crowd = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, name: `C${i}`, x: 0, z: 1 + i * 0.5 }));
		expect(fieldOfView(self, crowd)).toHaveLength(MAX_SEEN);
	});

	it('heads along the step it took', () => {
		expect(headingBetween({ x: 0, z: 0 }, { x: 0, z: 5 })).toBeCloseTo(0);
		expect(headingBetween({ x: 0, z: 0 }, { x: 5, z: 0 })).toBeCloseTo(Math.PI / 2);
		expect(headingBetween({ x: 1, z: 1 }, { x: 1, z: 1 }, 0.7)).toBe(0.7);
	});
});

describe('frames', () => {
	it('rounds, caps text and drops empty fields', () => {
		const f = buildFrame({
			kind: 'did',
			t: '2026-12-11T20:00:00.123Z',
			pos: { x: 1.23456, z: -7.891 },
			yaw: 1.234567,
			text: 'x'.repeat(2000),
			detail: { txSignature: 'sig', proofHash: undefined },
		});
		expect(f.pos).toEqual({ x: 1.23, z: -7.89 });
		expect(f.yaw).toBe(1.235);
		expect(f.text.length).toBe(600);
		expect(f.detail).toEqual({ txSignature: 'sig' });
		expect('sees' in f).toBe(false);
		expect('status' in f).toBe(false);
		expect(JSON.stringify(f)).not.toContain('undefined');
	});

	it('rejects an unknown kind', () => {
		expect(() => buildFrame({ kind: 'teleported', pos: { x: 0, z: 0 } })).toThrow(/unknown/);
		expect(FRAME_KINDS).toContain('thought');
	});

	it('cleanFrame turns non-finite numbers into null', () => {
		expect(cleanFrame({ a: NaN, b: [1, Infinity], c: undefined })).toEqual({ a: null, b: [1, null] });
	});

	it('captions every kind', () => {
		const pos = { x: 2, z: -3 };
		expect(captionFor(buildFrame({ kind: 'joined', pos }), 'Aria')).toMatch(/Aria came on duty/);
		expect(captionFor(buildFrame({ kind: 'moved', pos }), 'Aria')).toBe('Aria walked to 2.0, -3.0.');
		expect(captionFor(buildFrame({ kind: 'status', pos, status: 'seeking' }), 'Aria')).toBe('Aria is looking for work.');
		expect(captionFor(buildFrame({ kind: 'thought', pos, text: 'I should verify more.' }))).toBe('I should verify more.');
	});

	it('names the district an agent stands in', () => {
		expect(placeName({ x: 17, z: -5 })).toBe('AGORA · BAZAAR ROW');
		expect(placeName({ x: 0.5, z: 0.5 })).toBe('AGORA · THE COMMONS');
	});
});

describe('per-agent chain', () => {
	const frames = [
		buildFrame({ kind: 'joined', t: '2026-12-11T20:00:00Z', pos: { x: 0, z: 0 } }),
		buildFrame({ kind: 'status', t: '2026-12-11T20:01:00Z', pos: { x: 1, z: 2 }, status: 'seeking' }),
		buildFrame({
			kind: 'did',
			t: '2026-12-11T20:02:00Z',
			pos: { x: 3, z: 4 },
			yaw: 0.5,
			text: 'Aria claimed a Fetcher task.',
			sees: fieldOfView({ id: 'me', x: 3, z: 4, yaw: 0.5 }, [{ id: 'b', name: 'Sol', profession: 'scribe', x: 5, z: 8 }]),
			detail: { action: 'claimed_task', txSignature: '5xyz', cluster: 'devnet' },
		}),
	];

	it('verifies from genesis after a jsonb round trip', async () => {
		const { genesis, rows } = await tape(frames);
		const fromDb = rows.map((r) => ({ ...r, frame: jsonbRoundTrip(r.frame) }));
		expect(await verifyFrames(genesis, fromDb)).toEqual({ ok: true, verified: 3 });
	});

	it('verifies a later window from the head before it', async () => {
		const { rows } = await tape(frames);
		expect(await verifyFrames(rows[0].head, rows.slice(1))).toEqual({ ok: true, verified: 2 });
	});

	it('catches an edited frame', async () => {
		const { genesis, rows } = await tape(frames);
		const edited = rows.map((r) => ({ ...r }));
		edited[2] = { ...edited[2], frame: { ...edited[2].frame, text: 'Aria did nothing at all.' } };
		const res = await verifyFrames(genesis, edited);
		expect(res).toMatchObject({ ok: false, verified: 2, brokenAt: 3 });
		expect(res.reason).toMatch(/altered/);
	});

	it('catches a deleted frame', async () => {
		const { genesis, rows } = await tape(frames);
		const res = await verifyFrames(genesis, [rows[0], rows[2]]);
		expect(res).toMatchObject({ ok: false, brokenAt: 3 });
		expect(res.reason).toMatch(/frame 2 is missing/);
	});

	it('catches a frame re-sealed onto the wrong chain', async () => {
		const { genesis, rows } = await tape(frames);
		const other = await tape(frames, '00000000-0000-4000-8000-000000000000');
		const res = await verifyFrames(genesis, [rows[0], other.rows[1]]);
		expect(res).toMatchObject({ ok: false, brokenAt: 2 });
		expect(res.reason).toMatch(/does not follow/);
	});

	it('each agent has its own genesis', async () => {
		expect(await agentGenesis(CITIZEN)).not.toBe(await agentGenesis('00000000-0000-4000-8000-000000000000'));
	});

	it('refuses to verify without a starting head', async () => {
		const { rows } = await tape(frames);
		expect((await verifyFrames(null, rows)).ok).toBe(false);
	});
});
