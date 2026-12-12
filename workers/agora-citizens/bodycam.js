// agora-citizens: every agent citizen wears a bodycam.
//
// The keeper sits between the engine and the store, exactly like the mind
// (mind.js wrapStore): every write the engine makes about a citizen (where it
// stands, what state its loop is in, what it did, what it thought, what it
// plans) is also turned into a sealed bodycam frame for that citizen (frame
// format and chain: api/_lib/agent-bodycam.js). The engine is never slowed or
// broken by it: frames are written on a per-citizen queue after the real write
// has returned, and a failed frame is logged and dropped, never thrown.
//
// The keeper also holds the last known position of every citizen in the fleet,
// so each frame records who was actually in this agent's field of view.
//
// It is always on for agent citizens, like a duty camera: the world shows the
// lamp, /bodycam/agents lists the footage, and anyone can replay it. Set
// AGORA_BODYCAM=0 to run the worker without it (local experiments only).

import {
	MIN_MOVE_M,
	agentGenesis,
	buildFrame,
	fieldOfView,
	headingBetween,
	sealFrame,
} from '../../api/_lib/agent-bodycam.js';

export class BodycamKeeper {
	/**
	 * @param {{ store: { bodycamTip: Function, appendBodycamFrame: Function }, log?: object, cluster?: string, now?: () => number }} deps
	 */
	constructor({ store, log, cluster = 'devnet', now = () => Date.now() }) {
		this.store = store;
		this.cluster = cluster;
		this.log = log;
		this.now = now;
		/** @type {Map<string, { id:string, name:string, profession:string|null, x:number, z:number, yaw:number, status:string|null, tip:{seq:number, head:string}|null, queue:Promise<void>, lastReflectionAt:number|null, lastPlanAt:number|null }>} */
		this.agents = new Map();
		this.written = 0;
		this.failed = 0;
	}

	/** Start (or resume) a citizen's tape. Idempotent. */
	track({ id, name, profession, home }) {
		if (!id) return;
		const existing = this.agents.get(id);
		if (existing) {
			if (name) existing.name = name;
			if (profession) existing.profession = profession;
			return;
		}
		this.agents.set(id, {
			id,
			name: name || 'Citizen',
			profession: profession || null,
			x: Number(home?.x) || 0,
			z: Number(home?.z) || 0,
			yaw: 0,
			status: null,
			tip: null,
			queue: Promise.resolve(),
			lastReflectionAt: null,
			lastPlanAt: null,
		});
		this.record(id, 'joined', {});
	}

	others() {
		return this.agents.values();
	}

	/**
	 * Queue a frame. `move` (optional) is where the citizen is now; heading comes
	 * from the step it just took, so the camera looks where it walked.
	 */
	record(id, kind, { move = null, status, text, detail } = {}) {
		const a = this.agents.get(id);
		if (!a) return Promise.resolve();
		const t = new Date(this.now());
		if (move && Number.isFinite(move.x) && Number.isFinite(move.z)) {
			a.yaw = headingBetween(a, move, a.yaw);
			a.x = move.x;
			a.z = move.z;
		}
		if (status) a.status = status;
		// Snapshot now: by the time the queue reaches this frame the world has moved.
		const frame = buildFrame({
			kind,
			t,
			pos: { x: a.x, z: a.z },
			yaw: a.yaw,
			status: a.status,
			sees: fieldOfView({ id, x: a.x, z: a.z, yaw: a.yaw }, this.others()),
			text,
			detail,
		});
		a.queue = a.queue.then(() => this._write(a, frame)).catch(() => {});
		return a.queue;
	}

	async _write(a, frame) {
		try {
			if (!a.tip) {
				a.tip = (await this.store.bodycamTip(a.id)) || { seq: 0, head: await agentGenesis(a.id) };
			}
			const sealed = await sealFrame(a.tip.head, frame);
			const seq = a.tip.seq + 1;
			const ok = await this.store.appendBodycamFrame({ citizenId: a.id, seq, kind: frame.kind, frame, ...sealed });
			if (ok) {
				a.tip = { seq, head: sealed.head };
				this.written++;
			} else {
				// Another writer took this seq (a second worker during a lease
				// handover). Re-read the tip so the next frame chains onto the truth.
				a.tip = null;
				this.failed++;
				this.log?.warn?.('bodycam frame lost a race, resyncing', { citizen: a.name, seq });
			}
		} catch (err) {
			a.tip = null;
			this.failed++;
			this.log?.warn?.('bodycam frame failed', { citizen: a.name, err: err?.message });
		}
	}

	/** Wait for every queued frame (shutdown, tests). */
	async flush() {
		await Promise.all([...this.agents.values()].map((a) => a.queue));
	}

	/** Wrap a store so the engine's writes are also filmed. Returns the wrapper. */
	wrapStore(store) {
		const keeper = this;
		const handlers = {
			async upsertCitizen(target, [spec, info]) {
				const id = await target.upsertCitizen(spec, info);
				if (id && spec?.kind !== 'human') {
					keeper.track({ id, name: spec.displayName, profession: spec.profession, home: spec.home });
				}
				return id;
			},
			async setStatus(target, [citizenId, status, pos]) {
				await target.setStatus(citizenId, status, pos);
				keeper._onState(citizenId, status, pos);
			},
			async updateCitizen(target, [citizenId, patch]) {
				await target.updateCitizen(citizenId, patch);
				const pos = patch?.posX != null && patch?.posZ != null ? { x: Number(patch.posX), z: Number(patch.posZ) } : null;
				keeper._onState(citizenId, patch?.status ?? null, pos);
			},
			async appendActivity(target, [a]) {
				const id = await target.appendActivity(a);
				// A duplicate (null id) was filmed when it first happened.
				if (id != null) keeper._onActivity(a);
				return id;
			},
			async saveMind(target, [citizenId, mind]) {
				await target.saveMind(citizenId, mind);
				keeper._onMind(citizenId, mind);
			},
		};
		return new Proxy(store, {
			get(target, prop, receiver) {
				const h = handlers[prop];
				if (!h) return Reflect.get(target, prop, receiver);
				return (...args) => h(target, args);
			},
		});
	}

	_onState(id, status, pos) {
		const a = this.agents.get(id);
		if (!a) return;
		const moved = pos && Number.isFinite(pos.x) && Number.isFinite(pos.z) && Math.hypot(pos.x - a.x, pos.z - a.z) >= MIN_MOVE_M;
		const changed = status && status !== a.status;
		if (changed) this.record(id, 'status', { move: pos, status });
		else if (moved) this.record(id, 'moved', { move: pos });
		else if (pos && Number.isFinite(pos.x)) {
			// Small drift: keep the position true for everyone else's field of view
			// without spending a frame on it.
			a.x = pos.x;
			a.z = pos.z;
		}
	}

	_onActivity(act) {
		const id = act?.citizenId;
		if (!this.agents.has(id)) return;
		const move = act.worldX != null && act.worldZ != null ? { x: Number(act.worldX), z: Number(act.worldZ) } : null;
		this.record(id, 'did', {
			move,
			text: act.narrative,
			detail: {
				action: act.kind,
				taskId: act.taskId ?? undefined,
				taskPda: act.taskPda ?? undefined,
				profession: act.profession ?? undefined,
				reward: act.rewardLabel ?? undefined,
				txSignature: act.txSignature ?? undefined,
				cluster: act.txSignature ? this.cluster : undefined,
				proofHash: act.proofHash ?? undefined,
				deliverableUrl: act.deliverableUrl ?? undefined,
				counterpartyId: act.counterpartyCitizenId ?? undefined,
				counterparty: act.counterpartyCitizenId ? this.agents.get(act.counterpartyCitizenId)?.name : undefined,
			},
		});
	}

	_onMind(id, mind) {
		const a = this.agents.get(id);
		if (!a || !mind) return;
		const latest = mind.reflections?.[mind.reflections.length - 1];
		if (latest?.text && latest.at !== a.lastReflectionAt) {
			a.lastReflectionAt = latest.at;
			this.record(id, 'thought', { text: latest.text });
		}
		const plan = mind.plan;
		if (plan?.steps?.length && plan.at !== a.lastPlanAt) {
			a.lastPlanAt = plan.at;
			this.record(id, 'planned', {
				text: plan.steps.map((s, i) => `${i + 1}. ${s}`).join(' '),
				detail: { steps: plan.steps.map(String) },
			});
		}
	}
}
