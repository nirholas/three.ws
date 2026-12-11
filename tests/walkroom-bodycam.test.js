// Somebody filming with a bodycam must be visible to everyone in the world. The
// room publishes a `bodycam` flag on the player; peers render a chest lamp and a
// REC nameplate off it. The server owns the flag like every other schema field.
import { describe, it, expect } from 'vitest';
import { Encoder, Reflection } from '@colyseus/schema';
import { WalkRoom } from '../multiplayer/src/rooms/WalkRoom.js';
import { Player, WalkState } from '../multiplayer/src/schemas.js';
import { ModerationStore } from '../multiplayer/src/moderation.js';

function makeRoom({ actionOk = () => true } = {}) {
	const room = Object.create(WalkRoom.prototype);
	const player = new Player();
	Object.defineProperty(room, 'state', {
		value: { players: new Map([['s1', player]]) },
		writable: true,
		configurable: true,
	});
	room._actionOk = actionOk;
	room._moderation = new ModerationStore();
	return { room, player, client: { sessionId: 's1' } };
}

describe('bodycam-state sets the recording flag', () => {
	it('starts off, turns on, turns off', () => {
		const { room, player, client } = makeRoom();
		expect(player.bodycam).toBe(false);
		room._handleBodycamState(client, { on: true });
		expect(player.bodycam).toBe(true);
		room._handleBodycamState(client, { on: false });
		expect(player.bodycam).toBe(false);
	});

	it('only a literal true turns it on', () => {
		const { room, player, client } = makeRoom();
		for (const payload of [{ on: 'yes' }, { on: 1 }, {}, null, 'on']) {
			room._handleBodycamState(client, payload);
			expect(player.bodycam).toBe(false);
		}
	});

	it('a rate-limited toggle changes nothing', () => {
		const { room, player, client } = makeRoom({ actionOk: () => false });
		room._handleBodycamState(client, { on: true });
		expect(player.bodycam).toBe(false);
	});

	it('ignores a client with no player', () => {
		const { room } = makeRoom();
		expect(() => room._handleBodycamState({ sessionId: 'ghost' }, { on: true })).not.toThrow();
	});

	it('bodycam is a synced schema field that reaches a peer', () => {
		const state = new WalkState();
		const p = new Player();
		p.id = 's1';
		p.bodycam = true;
		state.players.set('s1', p);
		const encoder = new Encoder(state);
		const decoder = Reflection.decode(Reflection.encode(encoder));
		decoder.decode(encoder.encodeAll());
		expect(decoder.state.players.get('s1').bodycam).toBe(true);
	});

	it('is appended after every existing Player field', () => {
		const fields = Object.keys(Player[Symbol.metadata] ?? {})
			.filter((k) => !Number.isNaN(Number(k)))
			.map((k) => Player[Symbol.metadata][k].name);
		if (fields.length) {
			expect(fields[fields.length - 1]).toBe('bodycam');
			expect(fields[fields.length - 2]).toBe('voiceMuted');
		}
	});
});
