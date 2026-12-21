// What to call an account in front of other people.
//
// `users.display_name` is not always something the person chose: before
// 2026-12-21, Google, Microsoft and SAML sign-in stored the part of the email
// before the "@" there when the provider sent no name. Those rows still exist,
// so any surface that prints a stored name to strangers goes through here.

/**
 * True when a stored name gives away an email address: the local part of the
 * account's own email, or a whole address.
 *
 * @param {string|null|undefined} name
 * @param {string|null|undefined} email the account's email, when known
 */
export function isEmailDerivedName(name, email) {
	const n = String(name || '').trim().toLowerCase();
	if (!n) return false;
	if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(n)) return true;
	const at = String(email || '').indexOf('@');
	return at > 0 && n === String(email).slice(0, at).trim().toLowerCase();
}

/**
 * A chosen display name, else the username, else `fallback`. Never the email.
 *
 * @param {{display_name?: string|null, username?: string|null, email?: string|null}|null|undefined} user
 * @param {string} fallback
 */
export function publicName(user, fallback) {
	const name = user?.display_name;
	if (name && !isEmailDerivedName(name, user.email)) return name;
	return user?.username || fallback;
}
