import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createImapPoller } from '../src/imap-watch.js';
import { CompanionError } from '../src/client.js';

const URGENT = 'Action required: payment declined';

function setup({ min = 60, redact = false, user = 'me@example.test' } = {}) {
	const box = { uidValidity: 7n, uidNext: 1, mail: [], ranges: [], connectError: null, options: null, closed: 0, locks: 0, fetchError: null };
	class ImapFlow extends EventEmitter {
		constructor(options) {
			super();
			box.options = options;
		}

		async connect() {
			if (box.connectError) {
				this.emit('error', box.connectError);
				throw box.connectError;
			}
		}

		async getMailboxLock(folder, options) {
			assert.equal(options.readOnly, true);
			this.mailbox = { uidValidity: box.uidValidity, uidNext: box.uidNext };
			box.locks += 1;
			return { release() { box.locks -= 1; } };
		}

		async* fetch(range, query) {
			assert.deepEqual(query, { uid: true, envelope: true });
			box.ranges.push(range);
			if (box.fetchError) {
				// A real connection emits first; the pending command rejects later.
				this.emit('error', box.fetchError);
				await new Promise((resolve) => { setImmediate(resolve); });
				throw new Error('Connection not available');
			}
			const [from, to] = range.split(':').map(Number);
			yield* box.mail.filter((m) => m.uid >= from && m.uid <= to);
		}

		async logout() { box.closed += 1; }

		close() { box.closed += 1; }
	}
	const sent = [];
	const attempts = [];
	const failures = [];
	const client = {
		async send(event) {
			attempts.push(event.title);
			const failure = failures.shift();
			if (failure) throw failure;
			sent.push(event);
		},
	};
	const lines = [];
	const warnings = [];
	const poll = createImapPoller({
		ImapFlow, client, host: 'imap.example.test', user, pass: 'pw', min, redact,
		log: (line) => lines.push(line), warn: (line) => warnings.push(line),
	});
	const arrive = (subject, from = { name: 'Bank', address: 'a@bank.example' }) => {
		box.mail.push({ uid: box.uidNext, envelope: { subject, from: [from] } });
		box.uidNext += 1;
	};
	return { box, sent, attempts, failures, lines, warnings, poll, arrive };
}

describe('createImapPoller', () => {
	it('ignores old mail, then sends only what clears the threshold', async () => {
		const { box, sent, lines, poll, arrive } = setup();
		arrive(URGENT);
		await poll();
		arrive('Lunch');
		arrive(URGENT);
		await poll();
		await poll();
		assert.deepEqual(sent.map((e) => [e.title, e.sender, e.sender_id]), [[URGENT, 'Bank', 'a@bank.example']]);
		assert.equal(lines.length, 2);
		assert.equal(box.options.secure, true);
		assert.equal(box.closed, 3);
		assert.equal(box.locks, 0);
	});

	it('sends the first mail to reach an empty mailbox', async () => {
		const { sent, poll, arrive } = setup();
		await poll();
		await poll();
		arrive(URGENT);
		await poll();
		assert.equal(sent.length, 1);
	});

	it('retries a failed send, in order and without repeating earlier ones', async () => {
		const { sent, attempts, failures, poll, arrive, warnings } = setup();
		await poll();
		arrive(`${URGENT} 1`);
		arrive(`${URGENT} 2`);
		arrive(`${URGENT} 3`);
		failures.push(null, new CompanionError('down', { status: 503 }));
		await poll();
		assert.match(warnings[0], /will retry/);
		await poll();
		assert.deepEqual(attempts.map((title) => title.at(-1)), ['1', '2', '2', '3']);
		assert.equal(new Set(sent.map((e) => e.id)).size, 3);
	});

	it('skips a message the API rejects, and ends when the token is refused', async () => {
		const { sent, failures, poll, arrive, lines } = setup();
		await poll();
		arrive(`${URGENT} 1`);
		arrive(`${URGENT} 2`);
		failures.push(new CompanionError('bad', { status: 400 }));
		await poll();
		assert.equal(sent.length, 1);
		assert.match(lines[0], /fail/);
		arrive(URGENT);
		failures.push(new CompanionError('revoked', { status: 401 }));
		await assert.rejects(poll(), /revoked/);
	});

	it('gives up on a mail the API keeps failing on, and sends the ones behind it', async () => {
		const { sent, attempts, failures, poll, arrive, warnings, lines } = setup();
		await poll();
		arrive(`${URGENT} 1`);
		arrive(`${URGENT} 2`);
		for (let i = 0; i < 5; i += 1) failures.push(new CompanionError('internal error', { status: 500 }));
		for (let i = 0; i < 4; i += 1) await poll();
		assert.equal(sent.length, 0);
		await poll();
		assert.deepEqual(attempts.map((title) => title.at(-1)), ['1', '1', '1', '1', '1', '2']);
		assert.deepEqual(sent.map((e) => e.title.at(-1)), ['2']);
		assert.match(warnings.at(-1), /skipping this mail/);
		assert.match(lines[0], /fail/);
	});

	it('never gives up on a mail while the API cannot be reached or asks to wait', async () => {
		for (const status of [0, 408, 429]) {
			const { sent, failures, poll, arrive } = setup();
			await poll();
			arrive(URGENT);
			for (let i = 0; i < 20; i += 1) failures.push(new CompanionError('later', { status }));
			for (let i = 0; i < 20; i += 1) await poll();
			assert.equal(sent.length, 0);
			await poll();
			assert.equal(sent.length, 1);
		}
	});

	it('survives a connection that drops during a fetch', async () => {
		const { box, sent, poll, arrive, warnings } = setup();
		await poll();
		arrive(URGENT);
		box.fetchError = new Error('socket closed');
		await poll();
		assert.match(warnings[0], /Connection not available/);
		assert.equal(box.locks, 0);
		box.fetchError = null;
		await poll();
		assert.equal(sent.length, 1);
	});

	it('keeps polling when a login is refused for now or worked earlier', async () => {
		const refusal = (code) => Object.assign(new Error('Command failed'), {
			authenticationFailed: true, serverResponseCode: code, responseText: 'Try later',
		});
		for (const code of ['UNAVAILABLE', 'INUSE', 'LIMIT']) {
			const { box, poll, warnings } = setup();
			box.connectError = refusal(code);
			await poll();
			assert.deepEqual(warnings, ['imap: Command failed: Try later']);
		}
		const { box, poll, warnings } = setup();
		await poll();
		box.connectError = refusal('AUTHENTICATIONFAILED');
		await poll();
		assert.equal(warnings.length, 1);
	});

	it('survives a dropped connection but not a refused login', async () => {
		const { box, poll, warnings } = setup();
		box.connectError = new Error('socket closed');
		await poll();
		assert.match(warnings[0], /socket closed/);
		box.connectError = Object.assign(new Error('no'), { authenticationFailed: true });
		await assert.rejects(poll(), /refused the login/);
	});

	it('reads a large backlog in bounded steps', async () => {
		const { box, sent, poll, arrive } = setup();
		await poll();
		for (let i = 0; i < 250; i += 1) arrive(URGENT);
		await poll();
		assert.equal(sent.length, 200);
		await poll();
		assert.equal(sent.length, 250);
		assert.deepEqual(box.ranges, ['1:200', '201:250']);
	});

	it('starts again from now when the server renumbers or gives no UIDNEXT', async () => {
		const { box, sent, poll, arrive, warnings } = setup();
		await poll();
		arrive(URGENT);
		box.uidValidity = 8n;
		await poll();
		assert.equal(sent.length, 0);
		box.uidNext = undefined;
		await poll();
		assert.match(warnings[0], /UIDNEXT/);
		assert.equal(sent.length, 0);
	});

	it('gives the same UID in two mailboxes different ids', async () => {
		const ids = [];
		for (const user of ['one@example.test', 'two@example.test']) {
			const { sent, poll, arrive } = setup({ user });
			await poll();
			arrive(URGENT);
			await poll();
			ids.push(sent[0].id);
			assert.ok(!sent[0].id.includes('example'));
		}
		assert.notEqual(ids[0], ids[1]);
	});

	it('leaves out the generated line with redact', async () => {
		for (const redact of [false, true]) {
			const { sent, poll, arrive } = setup({ redact });
			await poll();
			arrive(URGENT);
			await poll();
			assert.equal(sent[0].body, redact ? undefined : `Bank emailed you: ${URGENT}.`);
		}
	});

	it('strips terminal control codes from subjects it prints', async () => {
		const { lines, poll, arrive } = setup();
		await poll();
		arrive('hi \u001b]0;owned\u0007\u009b2J');
		await poll();
		assert.doesNotMatch(lines[0], /[\u0000-\u001f\u007f-\u009f]/);
	});
});
