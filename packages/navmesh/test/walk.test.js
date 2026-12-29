// Walking an avatar along a path.
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Object3D, Vector3 } from 'three';
import { bakeNavmesh, findPath, walkPath, walkTo, WalkError } from '../src/index.js';
import { GOAL, START, box, distToWall, fastTicker, floor, hillHeight, hills, samples, sceneOf, wallScene } from './support/scenes.js';

let navmesh;
before(async () => {
	({ navmesh } = await bakeNavmesh(wallScene()));
});

function avatarAt({ x, y, z }) {
	const avatar = new Object3D();
	avatar.position.set(x, y, z);
	return avatar;
}

const line = [START, { x: -1, y: 0, z: 0 }];

describe('walkTo', () => {
	it('walks around the wall and fires walk and walk-end', async () => {
		const avatar = avatarAt(START);
		const fired = [];
		let steps = 0;
		const res = await walkTo(avatar, GOAL, { navmesh, speed: 2, stateMachine: { fire: (e) => fired.push(e) }, ticker: fastTicker(), onStep: () => steps++ });
		assert.equal(res.status, 'arrived');
		assert.ok(res.distance_m > 12);
		assert.ok(steps > 100);
		assert.deepEqual(fired, ['walk', 'walk-end']);
		assert.ok(Math.hypot(avatar.position.x - GOAL.x, avatar.position.z - GOAL.z) < 0.1);
	});

	it('comes no closer to the wall than the planned path, at any speed', async () => {
		for (const agentRadius of [0.1, 0.3]) {
			const bake = await bakeNavmesh(wallScene(), { agentRadius, cellSize: 0.05 });
			const planned = Math.min(...samples(findPath(bake.navmesh, START, GOAL)).map(distToWall));
			assert.ok(planned > agentRadius - 0.1);
			for (const speed of [0.5, 1.4, 5]) {
				let nearest = Infinity;
				await walkTo(avatarAt(START), GOAL, { navmesh: bake.navmesh, speed, ticker: fastTicker(), onStep: (s) => (nearest = Math.min(nearest, distToWall(s.position))) });
				assert.ok(nearest > planned - 0.02, `${nearest} m at ${speed} m/s with radius ${agentRadius}`);
			}
			bake.navmesh.dispose();
		}
	});

	it('faces its way and stands upright, however it was turned before', async () => {
		const turns = {
			none: () => {},
			'lookAt behind': (a) => a.lookAt(-4, 0, -9),
			'lookAt up and behind': (a) => a.lookAt(-5, 3, -9),
			quaternion: (a) => a.quaternion.setFromAxisAngle(new Vector3(0, 1, 0), (170 * Math.PI) / 180),
			'rotation.y': (a) => (a.rotation.y = -3),
		};
		for (const [name, turn] of Object.entries(turns)) {
			for (const [x, z] of [[-4, 8], [-4, -8], [-9, 0]]) {
				const avatar = avatarAt(START);
				turn(avatar);
				await walkTo(avatar, { x, y: 0, z }, { navmesh, ticker: fastTicker() });
				const facing = avatar.getWorldDirection(new Vector3());
				const way = new Vector3(x - START.x, 0, z - START.z).normalize();
				assert.ok(facing.distanceTo(way) < 0.05, `${name}, walking to ${x}, ${z}: faces ${facing.toArray()}`);
			}
		}
	});

	it('follows the ground over hills', async () => {
		const bake = await bakeNavmesh(sceneOf(hills()));
		const at = (x, z) => ({ x, y: hillHeight(x, z), z });
		let worst = 0;
		await walkTo(avatarAt(at(-8, 0)), at(8, 0), {
			navmesh: bake.navmesh,
			ticker: fastTicker(),
			onStep: ({ position: p }) => (worst = Math.max(worst, Math.abs(p.y - hillHeight(p.x, p.z)))),
		});
		assert.ok(worst < 0.3, `${worst} m off the ground`);
		bake.navmesh.dispose();
	});

	it('walks onto the navmesh without a jump when it starts beside it', async () => {
		const avatar = avatarAt({ x: -10.8, y: 0, z: 0 });
		let last = avatar.position.x;
		let jump = 0;
		await walkTo(avatar, START, {
			navmesh,
			ticker: fastTicker(),
			onStep: ({ position }) => {
				jump = Math.max(jump, Math.abs(position.x - last));
				last = position.x;
			},
		});
		assert.ok(jump < 0.1, `${jump} m in one frame`);
	});

	it('moves through a character controller when one is given', async () => {
		const avatar = avatarAt(START);
		let moves = 0;
		const character = {
			pos: { ...START },
			move(d) {
				moves++;
				this.pos = { x: this.pos.x + d.x, y: 0, z: this.pos.z + d.z };
				return { position: { ...this.pos } };
			},
		};
		const res = await walkTo(avatar, GOAL, { navmesh, character, ticker: fastTicker() });
		assert.equal(res.status, 'arrived');
		assert.ok(moves > 50);
		assert.ok(Math.hypot(avatar.position.x - GOAL.x, avatar.position.z - GOAL.z) < 0.15);
	});

	it('rejects when there is no navmesh or no way', async () => {
		await assert.rejects(walkTo(avatarAt(START), GOAL), { code: 'no_navmesh' });
		await assert.rejects(walkTo(avatarAt(START), { x: 80, z: 0 }, { navmesh, ticker: fastTicker() }), { code: 'unreachable', reason: 'goal_off_navmesh' });
		await assert.rejects(walkTo(avatarAt(START), { x: 12, y: 0, z: 0 }, { navmesh, ticker: fastTicker() }), (err) => {
			assert.equal(err.code, 'unreachable');
			assert.ok(Math.abs(err.nearest.x - 10) < 0.6);
			assert.deepEqual(err.partial.at(-1), err.nearest);
			return true;
		});
	});

	it('takes maxSnap from the caller, 0 included', async () => {
		const outside = { x: -13, y: 0, z: 0 };
		await assert.rejects(walkTo(avatarAt(START), outside, { navmesh, ticker: fastTicker() }), { reason: 'goal_off_navmesh' });
		assert.equal((await walkTo(avatarAt(START), outside, { navmesh, maxSnap: 4, ticker: fastTicker() })).status, 'arrived');
		const beside = { x: -10.2, y: 0, z: 0 };
		assert.equal((await walkTo(avatarAt(START), beside, { navmesh, ticker: fastTicker() })).status, 'arrived');
		await assert.rejects(walkTo(avatarAt(START), beside, { navmesh, maxSnap: 0, ticker: fastTicker() }), { reason: 'goal_off_navmesh' });
		// 0.1 has no exact 32-bit form, and must still count as on the navmesh.
		assert.equal((await walkTo(avatarAt(START), { x: -8.1, y: 0, z: 7.3 }, { navmesh, maxSnap: 0, ticker: fastTicker() })).status, 'arrived');
	});

	it('uses the state machine of the avatar and reports the distances', async () => {
		const avatar = avatarAt(START);
		const fired = [];
		avatar.userData.stateMachine = { fire: (e) => fired.push(e) };
		const left = [];
		const res = await walkTo(avatar, { x: -4, y: 0, z: 5 }, { navmesh, ticker: fastTicker(), onStep: (s) => left.push(s.remaining_m) });
		assert.deepEqual(fired, ['walk', 'walk-end']);
		assert.ok(Math.abs(res.distance_m - 5) < 0.15 && Math.abs(res.path_m - 5) < 0.05, `${res.distance_m} m of ${res.path_m} m`);
		assert.ok(Math.abs(left[0] - 5) < 0.05);
		assert.equal(left.at(-1), 0);
	});

	it('stops where it is when cancelled', async () => {
		const avatar = avatarAt(START);
		const ac = new AbortController();
		const fired = [];
		let frames = 0;
		await assert.rejects(
			walkTo(avatar, GOAL, { navmesh, signal: ac.signal, stateMachine: { fire: (e) => fired.push(e) }, ticker: fastTicker(), onStep: () => ++frames === 30 && ac.abort() }),
			(err) => err instanceof WalkError && err.code === 'cancelled' && err.position.x === avatar.position.x,
		);
		assert.equal(frames, 30);
		assert.deepEqual(fired, ['walk', 'walk-end']);
		assert.ok(avatar.position.x < 0);
	});

	it('reports a stuck walk instead of claiming arrival', async () => {
		const character = { move: () => ({ position: { ...START } }) };
		await assert.rejects(walkTo(avatarAt(START), GOAL, { navmesh, character, ticker: fastTicker() }), { code: 'stuck' });
	});
});

describe('walkPath', () => {
	it('does not move when it is already cancelled', async () => {
		const avatar = avatarAt(START);
		await assert.rejects(walkPath(avatar, line, { signal: AbortSignal.abort(), ticker: fastTicker() }), { code: 'cancelled' });
		assert.equal(avatar.position.x, START.x);
	});

	it('walks a path that ends right above its start', async () => {
		const stairs = [
			{ x: 0, y: 0, z: 0 },
			{ x: 3, y: 1, z: 0 },
			{ x: 3, y: 2, z: 3 },
			{ x: 0, y: 3, z: 0 },
		];
		const avatar = avatarAt(stairs[0]);
		const res = await walkPath(avatar, stairs, { ticker: fastTicker() });
		assert.ok(res.distance_m > 8);
		assert.equal(avatar.position.y, 3);
	});

	it('refuses a speed that is not a number', async () => {
		await assert.rejects(walkPath(avatarAt(START), line, { speed: NaN, ticker: fastTicker() }), TypeError);
	});

	it('refuses a waypoint without a finite x and z', async () => {
		for (const bad of [{ x: 1, y: 0 }, { x: NaN, y: 0, z: 0 }, { x: 0, y: 0, z: Infinity }]) {
			await assert.rejects(walkPath(avatarAt(START), [START, bad], { ticker: fastTicker() }), TypeError);
		}
	});

	it('skips a frame whose time is not a positive number', async () => {
		const avatar = avatarAt(START);
		const ticker = (cb) => {
			for (const dt of [0.016, NaN, undefined, Infinity, -1, 0]) cb(dt);
			return fastTicker()(cb);
		};
		assert.equal((await walkPath(avatar, line, { ticker })).status, 'arrived');
		assert.equal(avatar.position.x, -1);
	});

	it('ends the walk and passes the error on when a callback throws', async () => {
		const boom = new Error('boom');
		const thrower = () => {
			throw boom;
		};
		for (const broken of [{ onStep: thrower }, { character: { move: thrower } }]) {
			const fired = [];
			let running = 0;
			const ticker = (cb) => {
				running++;
				const id = setInterval(cb, 1, 0.016);
				return () => {
					clearInterval(id);
					running--;
				};
			};
			await assert.rejects(walkPath(avatarAt(START), line, { ...broken, ticker, stateMachine: { fire: (e) => fired.push(e) } }), boom);
			assert.equal(running, 0);
			assert.deepEqual(fired, ['walk', 'walk-end']);
		}
		await assert.rejects(walkPath(avatarAt(START), line, { ticker: thrower }), boom);
	});

	it('runs on its own clock when no ticker is given', async () => {
		const res = await walkPath(avatarAt(START), [START, { x: -3.5, y: 0, z: 0 }], { speed: 3 });
		assert.equal(res.status, 'arrived');
	});

	it('follows a path from findPath', async () => {
		const res = await walkPath(avatarAt(START), findPath(navmesh, START, GOAL), { navmesh, ticker: fastTicker() });
		assert.equal(res.status, 'arrived');
	});
});

describe('two floors', () => {
	it('stays on the floor it walks on', async () => {
		const bake = await bakeNavmesh(sceneOf(floor(), box(0, 0, 6, 6, 0.2, 3)));
		let highest = 0;
		await walkTo(avatarAt({ x: -6, y: 0, z: 0 }), { x: 6, y: 0, z: 0 }, { navmesh: bake.navmesh, ticker: fastTicker(), onStep: ({ position }) => (highest = Math.max(highest, position.y)) });
		assert.ok(highest < 0.2);
		bake.navmesh.dispose();
	});
});
