// /report: file a content report or privacy request, and check one by reference.
// API: api/report.js. Field rules live on the server; this page shows the server's
// own message next to the field it names, so the two cannot disagree.
import './trust.css';
import './report.css';

const $ = (id) => document.getElementById(id);
const form = $('rp-form');
const fields = $('rp-fields');
const done = $('rp-done');

const DETAILS = {
	intimate_image: 'Anything that helps us find it (optional)',
	child_safety: 'Anything that helps us find it (optional)',
	likeness: 'Who is it, and what was copied?',
	illegal: 'What is illegal about it, and in which country?',
	rules: 'Which rule does it break, and how?',
	privacy: 'Anything we should know (account name, wallet address, what is wrong)',
};
const FAITH = {
	intimate_image: 'I believe in good faith that this image was shared without the consent of the person in it.',
	illegal: 'What I wrote is accurate and complete, as far as I know.',
};
const CONTACT_REQUIRED = new Set(['intimate_image', 'privacy']);

// Only what the law sets a time for gets a date or a time here.
function promise({ kind, request, due_at }) {
	if (kind === 'intimate_image') return `We will remove it by ${date(due_at)}.`;
	if (kind === 'privacy') return request === 'opt_out' ? 'We will act on it within 15 business days.' : 'We will answer within one month.';
	return 'We will review it as soon as we can.';
}

const kind = () => form.elements.kind.value;

function showKind() {
	const k = kind();
	fields.hidden = !k;
	if (!k) return;
	for (const el of fields.querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(k);
	$('rp-details-label').textContent = DETAILS[k];
	$('rp-contact-label').textContent = CONTACT_REQUIRED.has(k) ? 'Your email' : 'Your email (optional)';
	$('rp-faith-label').textContent = FAITH[k] || '';
	// A tick made for one statement must not count for another.
	$('rp-faith').checked = false;
	$('rp-send').textContent = k === 'privacy' ? 'Send request' : 'Send report';
	clearErrors();
}

const CONTROL = { kind: 'rp-kind', request: 'rp-request', urls: 'rp-urls', details: 'rp-details', contact: 'rp-contact', signed_name: 'rp-signed', good_faith: 'rp-faith' };

function clearErrors() {
	for (const el of form.querySelectorAll('.rp-err')) el.hidden = true;
	for (const id of Object.values(CONTROL)) $(id).removeAttribute('aria-invalid');
}

function showError(field, message) {
	const slot = field ? $(`rp-${field}-err`) : null;
	const el = slot || $('rp-form-err');
	el.textContent = message;
	el.hidden = false;
	if (slot) {
		$(CONTROL[field]).setAttribute('aria-invalid', 'true');
		$(CONTROL[field]).focus();
	}
}

async function api(url, init) {
	let res;
	try {
		res = await fetch(url, init);
	} catch {
		return { ok: false, message: 'You seem to be offline, so this was not sent. Check your connection and try again, or email abuse@three.ws.' };
	}
	const body = await res.json().catch(() => null);
	if (res.ok && body?.ok) return { ok: true, body };
	return {
		ok: false,
		field: body?.field,
		message: body?.error_description || body?.message || 'Something went wrong on our side, so this was not sent. Try again, or email abuse@three.ws.',
	};
}

const date = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });

form.addEventListener('change', (e) => e.target.name === 'kind' && showKind());

form.addEventListener('submit', async (e) => {
	e.preventDefault();
	clearErrors();
	const f = form.elements;
	const k = kind();
	const button = $('rp-send');
	const label = button.textContent;
	button.disabled = true;
	button.textContent = 'Sending';
	const out = await api('/api/report', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			kind: k,
			request: k === 'privacy' ? f.request.value : undefined,
			urls: k === 'privacy' ? '' : f.urls.value,
			details: f.details.value,
			contact: f.contact.value,
			signed_name: k === 'intimate_image' ? f.signed_name.value : undefined,
			on_behalf: k === 'intimate_image' && f.on_behalf.checked,
			good_faith: f.good_faith.checked,
		}),
	});
	button.disabled = false;
	button.textContent = label;
	if (!out.ok) return showError(out.field, out.message);
	$('rp-ref').textContent = out.body.ref;
	$('rp-due').textContent = promise({ kind: k, request: f.request.value, due_at: out.body.due_at });
	form.reset();
	showKind();
	form.hidden = true;
	done.hidden = false;
	done.focus();
});

$('rp-again').addEventListener('click', () => {
	done.hidden = true;
	form.hidden = false;
	form.elements.kind[0].focus();
});

$('rp-copy').addEventListener('click', async (e) => {
	const button = e.currentTarget;
	try {
		await navigator.clipboard.writeText($('rp-ref').textContent);
		button.textContent = 'Copied';
	} catch {
		// Clipboard blocked: select the text so one keystroke copies it.
		getSelection().selectAllChildren($('rp-ref'));
		button.textContent = 'Press Ctrl+C';
	}
	button.addEventListener('blur', () => (button.textContent = 'Copy'), { once: true });
});

const STATUS = { open: 'Being reviewed', actioned: 'We acted on it', declined: 'No action taken' };

async function check(ref) {
	const box = $('rp-status');
	const button = $('rp-check-go');
	button.disabled = true;
	box.textContent = 'Looking it up';
	const out = await api(`/api/report?ref=${encodeURIComponent(ref)}`);
	button.disabled = false;
	box.replaceChildren();
	const add = (tag, text, cls) => {
		const el = document.createElement(tag);
		el.textContent = text;
		if (cls) el.className = cls;
		box.append(el);
	};
	if (!out.ok) return add('p', out.message, 'rp-err');
	const r = out.body.report;
	add('h3', STATUS[r.status]);
	add('p', `${r.title}. Sent ${date(r.created_at)}.`);
	add('p', r.status === 'open' ? promise(r) : `Decided ${date(r.reviewed_at)}. ${r.decision}`);
}

$('rp-check-form').addEventListener('submit', (e) => {
	e.preventDefault();
	const ref = $('rp-check-ref').value.trim();
	if (ref) check(ref);
	else $('rp-check-ref').focus();
});

// Links from the receipt carry ?ref=, links from elsewhere on the site ?kind=
// and, for a page being reported, ?url=.
const params = new URLSearchParams(location.search);
if (params.get('ref')) {
	$('rp-check-ref').value = params.get('ref');
	check(params.get('ref'));
}
const wanted = [...form.elements.kind].find((el) => el.value === params.get('kind'));
if (wanted) wanted.checked = true;
if (params.get('url')) form.elements.urls.value = params.get('url').slice(0, 2000);
showKind();
