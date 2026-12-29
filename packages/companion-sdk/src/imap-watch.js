// Scores new mail on this machine and sends only what clears the threshold.
// Only sender and subject are read; the text of a message is never fetched.

import { createHash } from 'node:crypto';
import { decide } from './triage-rules.js';
import { printable } from './cli-helpers.js';

const MAX_UIDS_PER_POLL = 200;

// One mail that the API cannot process must not hold back all later mail.
const MAX_SERVER_ERRORS = 5;

// Login answers that mean "later", not "wrong password" (RFC 5530).
const LOGIN_LATER = new Set(['UNAVAILABLE', 'INUSE', 'LIMIT']);

/**
 * @param {object} options
 * @param {Function} options.ImapFlow the imapflow class
 * @param {object} options.client a createCompanionClient() instance
 * @param {number} options.min lowest score that is sent
 * @returns {() => Promise<void>} runs one poll. It rejects only when polling
 *   again cannot help: the mail login or the bridge token was refused.
 */
export function createImapPoller({
	ImapFlow, client, host, port = 993, user, pass, folder = 'INBOX', min, redact = false,
	log = () => {}, warn = () => {},
}) {
	// Two mailboxes can share a UID, so the message id also names the mailbox.
	const mailboxKey = createHash('sha256').update([host, user, folder].join('\0')).digest('hex').slice(0, 12);
	let lastUid = null;
	let validity = '';
	let loggedIn = false;
	let failing = { id: null, count: 0 };

	async function readNew(imap) {
		const lock = await imap.getMailboxLock(folder, { readOnly: true });
		try {
			const nextUid = Number(imap.mailbox.uidNext);
			if (!nextUid) throw new Error('the server did not say which message comes next (UIDNEXT)');
			const currentValidity = String(imap.mailbox.uidValidity || '');
			if (lastUid === null || validity !== currentValidity) {
				// First look, or the server renumbered: start from now, not from old mail.
				lastUid = nextUid - 1;
				validity = currentValidity;
			}
			const upTo = Math.min(nextUid - 1, lastUid + MAX_UIDS_PER_POLL);
			const messages = [];
			if (upTo > lastUid) {
				for await (const message of imap.fetch(`${lastUid + 1}:${upTo}`, { uid: true, envelope: true }, { uid: true })) {
					if (message.uid > lastUid && message.uid <= upTo) messages.push(message);
				}
			}
			return { messages: messages.sort((a, b) => a.uid - b.uid), upTo };
		} finally {
			lock.release();
		}
	}

	async function fetchNew() {
		const imap = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false });
		// Without a listener a dropped connection would end the process. The
		// command that was running rejects as well, and that is what is reported.
		imap.on('error', () => {});
		let connected = false;
		try {
			await imap.connect();
			connected = true;
			loggedIn = true;
			return await readNew(imap);
		} finally {
			if (connected) await imap.logout().catch(() => imap.close());
			else imap.close();
		}
	}

	return async function poll() {
		let found;
		try {
			found = await fetchNew();
		} catch (err) {
			// A password that has worked in this run is not wrong, whatever the server says.
			if (err.authenticationFailed && !loggedIn && !LOGIN_LATER.has(err.serverResponseCode)) {
				throw new Error('the mail server refused the login');
			}
			warn(`imap: ${printable(err.responseText ? `${err.message}: ${err.responseText}` : err.message)}`);
			return;
		}
		for (const message of found.messages) {
			const from = message.envelope?.from?.[0] || {};
			const event = {
				source_kind: 'email',
				title: message.envelope?.subject || '(no subject)',
				sender: from.name || from.address || 'Email',
				sender_id: from.address || undefined,
			};
			const verdict = decide(event, { threshold: min });
			const id = `local-imap:${mailboxKey}:${validity}:${message.uid}`;
			let mark = verdict.speak ? 'send' : 'keep';
			if (verdict.speak) {
				try {
					await client.send({
						title: event.title,
						sender: event.sender,
						sender_id: event.sender_id,
						app: 'Email',
						id,
						body: redact ? undefined : verdict.line,
						priority: verdict.importance >= 80 ? 'high' : 'normal',
					});
				} catch (err) {
					if (err.status === 401 || err.status === 403) throw err;
					let rejected = err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429;
					if (err.status >= 500) {
						failing = { id, count: failing.id === id ? failing.count + 1 : 1 };
						rejected = failing.count >= MAX_SERVER_ERRORS;
					}
					warn(`send failed${rejected ? ', skipping this mail' : ', will retry'}: ${printable(err.message)}`);
					// lastUid still points before this message, so the next poll retries it.
					if (!rejected) return;
					mark = 'fail';
				}
			}
			log(`${String(verdict.importance).padStart(3)} ${mark}  ${printable(event.sender)}: ${printable(event.title)}`);
			lastUid = message.uid;
		}
		lastUid = Math.max(lastUid, found.upTo);
	};
}
