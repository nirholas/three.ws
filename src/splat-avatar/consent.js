// The likeness consent a person gives before a scan of a real body becomes an
// avatar. One source of truth: the creator page renders this text and the
// avatars API checks the version and the subject before it stores the avatar,
// and records both (with a hash of the exact text) in the avatar's source_meta.

export const LIKENESS_CONSENT_VERSION = '2026-12-05';

export const LIKENESS_CONSENT_SUBJECTS = Object.freeze({
	self: 'This scan is of me.',
	consented_other: 'This scan is of another adult who has given me permission to turn it into an avatar.',
});

export const LIKENESS_CONSENT_TEXT =
	'I confirm the person in this scan is me, or an adult who gave me permission to make and use an avatar of them. ' +
	'I will not use the avatar to impersonate anyone or to deceive. Deleting the avatar deletes the scan.';
