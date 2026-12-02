// A satellite's stored secret sealed under Cloud KMS must not read as "not
// paired" while KMS is unreachable. Returning null there made the session
// endpoint answer 401 and the owner's attach answer 404 for a satellite that is
// still paired and whose secret is intact; the error has to reach wrap(), which
// answers 503 so the satellite retries.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({ row: null, decrypt: null }));

vi.mock('../api/_lib/db.js', () => ({
	sql: (strings, ...values) => {
		const text = strings.join('?');
		if (/from home_satellites/.test(text)) return Promise.resolve(state.row ? [state.row] : []);
		return Promise.resolve([]);
	},
}));

vi.mock('../api/_lib/secret-box.js', async (importOriginal) => {
	const actual = await importOriginal();
	return { ...actual, decryptSecret: (v) => state.decrypt(v) };
});

const { authenticateSatellite, getSatelliteForOwner } = await import('../api/_lib/home/satellites.js');
const { SecretBoxKmsError } = await import('../api/_lib/secret-box.js');

const ID = '6f1c1d2e-4b5a-4c3d-9e8f-0a1b2c3d4e5f';
const USER = '0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f6a';

beforeEach(() => {
	state.row = { id: ID, user_id: USER, agent_id: null, name: 'kitchen', viewer_secret_enc: 'kms1:sealed' };
});

describe('home satellites under Cloud KMS', () => {
	it('lets a KMS outage through instead of calling the satellite unpaired', async () => {
		state.decrypt = async () => { throw new SecretBoxKmsError('Cloud KMS open unavailable', { kmsStatus: 503 }); };
		await expect(authenticateSatellite(ID, 'secret')).rejects.toMatchObject({ name: 'SecretBoxKmsError', status: 503 });
		await expect(getSatelliteForOwner(ID, USER)).rejects.toMatchObject({ name: 'SecretBoxKmsError' });
	});

	it('still treats a secret no key can open as unpaired', async () => {
		state.decrypt = async () => { throw Object.assign(new Error('decrypt failed'), { name: 'OperationError' }); };
		await expect(authenticateSatellite(ID, 'secret')).resolves.toBeNull();
		await expect(getSatelliteForOwner(ID, USER)).resolves.toMatchObject({ secret: null });
	});

	it('authenticates the right secret and refuses the wrong one', async () => {
		state.decrypt = async () => 'the-real-secret';
		await expect(authenticateSatellite(ID, 'the-real-secret')).resolves.toMatchObject({ secret: 'the-real-secret' });
		await expect(authenticateSatellite(ID, 'the-wrong-secrt')).resolves.toBeNull();
	});
});
