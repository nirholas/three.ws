// /withdraw: the online withdrawal function for consumer purchases (docs/withdrawals.md).
// Files a `withdrawal` in the /report queue; field rules are the server's.
import './trust.css';
import './report.css';

const $ = (id) => document.getElementById(id);
const form = $('wd-form');
const INPUT = { signed_name: 'wd-name', details: 'wd-order', contact: 'wd-email' };

function clearErrors() {
	for (const el of form.querySelectorAll('.rp-err')) el.hidden = true;
	for (const id of Object.values(INPUT)) $(id).removeAttribute('aria-invalid');
}

function showError(field, message) {
	const known = Object.hasOwn(INPUT, field ?? '');
	const slot = $(known ? `wd-${field}-err` : 'wd-form-err');
	slot.textContent = message;
	slot.hidden = false;
	if (known) {
		$(INPUT[field]).setAttribute('aria-invalid', 'true');
		$(INPUT[field]).focus();
	}
}

form.addEventListener('input', clearErrors);

form.addEventListener('submit', async (e) => {
	e.preventDefault();
	clearErrors();
	const sent = { signed_name: form.signed_name.value.trim(), details: form.details.value.trim(), contact: form.contact.value.trim() };
	const button = $('wd-send');
	button.disabled = true;
	let res = null;
	try {
		res = await fetch('/api/report', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ kind: 'withdrawal', ...sent }),
		});
	} catch {
		/* handled below: nothing was sent */
	}
	const body = await res?.json().catch(() => null);
	button.disabled = false;
	if (!res?.ok || !body?.ok) {
		const own = res?.status === 400 || res?.status === 429;
		return showError(
			body?.field,
			own && body?.error_description
				? body.error_description
				: 'This was not sent. Try again, or email support@three.ws with your name and what you bought. An email counts too.',
		);
	}
	const rows = [
		['Reference', body.ref],
		['Name', sent.signed_name],
		['Purchase', sent.details],
		['Received', new Date().toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'long' })],
	];
	$('wd-receipt').replaceChildren(
		...rows.flatMap(([k, v]) => {
			const dt = document.createElement('dt');
			const dd = document.createElement('dd');
			dt.textContent = k;
			dd.textContent = v;
			return [dt, dd];
		}),
	);
	form.hidden = true;
	$('wd-done').hidden = false;
	$('wd-done').focus();
});
