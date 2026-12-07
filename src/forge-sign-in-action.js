// The Forge error panel's primary action when making a model needs an account.
//
// Retry can only be refused again for a visitor with no session, so the
// sign-in state hides it and puts a primary "Sign in" link in its place, which
// returns the visitor to the page with their prompt and settings kept. Every
// other error calls clearSignInAction so Retry comes back.

const ID = 'error-sign-in';

/**
 * @param {HTMLElement} retry the panel's Retry button
 * @param {{ href: string, label: string }} action where Sign in goes, and its text
 * @returns {HTMLAnchorElement} the Sign in link, so the caller can focus it
 */
export function showSignInAction(retry, { href, label }) {
	let a = retry.parentElement.querySelector(`#${ID}`);
	if (!a) {
		a = document.createElement('a');
		a.id = ID;
		a.className = 'btn btn--primary';
		retry.after(a);
	}
	a.href = href;
	a.textContent = label;
	retry.classList.add('is-hidden');
	return a;
}

/** @param {HTMLElement} retry the panel's Retry button */
export function clearSignInAction(retry) {
	retry.parentElement?.querySelector(`#${ID}`)?.remove();
	retry.classList.remove('is-hidden');
}
