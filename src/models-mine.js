// /models/mine: add a model, manage your listings, find what you bought.

import { apiFetch } from './api.js';
import { extensionOf, MODEL_EXTENSIONS, modelToGlb } from './print-file.js';
import { $, CATEGORIES, get, LICENSES, listingCard, loginUrl, money, node, priceLabel, read } from './models-lib.js';

const ACCESS = {
	free: ['Free', 'Anyone can download and print it.'],
	paid: ['For sale', 'People see a lower-detail copy and pay for the file.'],
	view_only: ['View only', 'People see a lower-detail copy. Nobody can download it.'],
};
const STATUS = { draft: 'Not published', processing: 'Being checked', live: 'Live', held: 'Waiting for a check', blocked: 'Refused' };

let account = { sales_open: false, can_be_paid: false, fee_percent: 0, max_bytes: 0 };
let forms = 0;

const send = (path, method, body) =>
	read(
		apiFetch(path, {
			method,
			...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
		}),
	);

const options = (map, chosen) => Object.entries(map).map(([value, label]) => node('option', { value, textContent: label, selected: value === chosen }));

/** The fields shared by "add" and "edit". Returns the element and a reader. */
function fields(m = {}) {
	const n = ++forms;
	const title = node('input', { type: 'text', required: true, maxLength: 100, value: m.title || '' });
	const description = node('textarea', { rows: 3, maxLength: 2000, value: m.description || '' });
	const category = node('select', {}, ...options(CATEGORIES, m.category || 'other'));
	const license = node('select', {}, ...options(LICENSES, m.license || 'cc-by'));
	const price = node('input', { type: 'number', min: 0.5, max: 10000, step: 0.01, inputMode: 'decimal', value: m.price_usd ?? '' });
	const net = node('p', { className: 'ml-note' });
	const priceBox = node('div', {}, node('label', {}, 'Price in dollars', price), net);
	const licenseBox = node('label', {}, 'What others may do with it', license);
	const access = () => root.querySelector(`input[name="access-${n}"]:checked`).value;
	const sync = () => {
		const paid = access() === 'paid';
		priceBox.hidden = !paid;
		price.disabled = !paid;
		price.required = paid;
		licenseBox.hidden = access() !== 'free';
		const usd = price.valueAsNumber;
		const fee = usd >= 0.5 ? Math.floor(usd * account.fee_percent) / 100 : 0;
		const wallet = 'To be paid, add a Solana wallet first. ';
		net.replaceChildren(
			fee ? `You get ${money(usd - fee)} per sale. three.ws keeps ${account.fee_percent}%. ` : `three.ws keeps ${account.fee_percent}% of each sale. `,
			...(account.can_be_paid ? [] : [wallet, node('a', { href: '/dashboard/monetize', textContent: 'Add a wallet' })]),
		);
	};
	// A model that already has a price keeps the choice, so its form still works.
	const offered = Object.entries(ACCESS).filter(([value]) => value !== 'paid' || account.sales_open || m.access === 'paid');
	const choices = offered.map(([value, [label, hint]]) =>
		node(
			'label',
			{ className: 'ml-choice' },
			node('input', { type: 'radio', name: `access-${n}`, value, checked: value === (m.access || 'free') }),
			node('span', {}, node('strong', { textContent: label }), hint),
		),
	);
	const root = node(
		'div',
		{ className: 'ml-fields' },
		node('label', {}, 'Name', title),
		node('label', {}, 'Description', description),
		node('label', {}, 'Category', category),
		node('fieldset', {}, node('legend', { textContent: 'Who can have it' }), ...choices),
		priceBox,
		licenseBox,
	);
	root.addEventListener('input', sync);
	sync();
	return {
		root,
		title,
		read: () => ({
			title: title.value,
			description: description.value,
			category: category.value,
			access: access(),
			...(access() === 'paid' ? { price_usd: price.valueAsNumber } : {}),
			...(access() === 'free' ? { license: license.value } : {}),
		}),
	};
}

function fail(box, err) {
	box.hidden = !err;
	box.textContent = err ? err.message : '';
}

// ── Add ─────────────────────────────────────────────────────────────────────

let file = null;
let form;

function pick(f) {
	fail($('ml-new-error'), null);
	if (!MODEL_EXTENSIONS.includes(extensionOf(f.name))) {
		return fail($('ml-new-error'), new Error(`That file type is not supported. Use ${MODEL_EXTENSIONS.map((e) => e.toUpperCase()).join(', ')}.`));
	}
	file = f;
	$('ml-file-name').textContent = f.name;
	if (!form.title.value) form.title.value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 100);
}

function newForm() {
	file = null;
	form = fields();
	$('ml-new').reset();
	$('ml-new-fields').replaceChildren(form.root);
	$('ml-file-name').textContent = 'Drop a file here, or choose one';
	$('ml-file-hint').textContent = `GLB, STL, 3MF, OBJ or PLY, up to ${Math.floor(account.max_bytes / 1048576)} MB`;
}

async function publish(event) {
	event.preventDefault();
	const go = $('ml-publish');
	const error = $('ml-new-error');
	fail(error, null);
	if (!file) return fail(error, new Error('Choose a file first.'));
	const step = (text) => (go.textContent = text);
	go.disabled = true;
	let made = null;
	try {
		step('Reading your file...');
		const glb = await modelToGlb(file.name, await file.arrayBuffer());
		if (glb.byteLength > account.max_bytes) throw new Error(`That model is over ${Math.floor(account.max_bytes / 1048576)} MB. Reduce its detail and try again.`);
		step('Uploading...');
		made = await send('/api/model-listings', 'POST', { ...form.read(), owns_rights: $('ml-rights').checked });
		const put = await fetch(made.upload_url, { method: made.method, headers: made.headers, body: glb }).catch(() => null);
		if (!put?.ok) {
			// Nothing arrived, so do not leave an empty listing behind.
			await send(`/api/model-listings/${made.id}`, 'DELETE').catch(() => {});
			made = null;
			throw new Error('The upload did not finish. Try again.');
		}
		step('Checking it...');
		const out = await send(`/api/model-listings/${made.id}/publish`, 'POST');
		if (out.status === 'live') return location.assign(`/models/${made.id}`);
		newForm();
	} catch (err) {
		fail(error, err);
		// The listing exists and shows the reason below, so clear the form.
		if (made) newForm();
	} finally {
		go.disabled = false;
		step('Publish');
	}
	if (made) await load();
}

// ── Your listings ───────────────────────────────────────────────────────────

function row(m) {
	const error = node('p', { className: 'ml-error', hidden: true });
	error.setAttribute('role', 'alert');
	const act = async (b, work) => {
		b.disabled = true;
		fail(error, null);
		try {
			await work();
			await load();
		} catch (err) {
			fail(error, err);
		} finally {
			b.disabled = false;
		}
	};
	const url = `/api/model-listings/${m.id}`;
	const open = m.status !== 'blocked';

	const editor = fields(m);
	const save = node('button', { type: 'submit', className: 'ml-btn ml-btn-main', textContent: 'Save' });
	const edit = node('form', { hidden: true }, editor.root, save);
	edit.addEventListener('submit', (e) => {
		e.preventDefault();
		act(save, () => send(url, 'PATCH', editor.read()));
	});

	const editBtn = node('button', { type: 'button', className: 'ml-btn', textContent: 'Edit' });
	editBtn.setAttribute('aria-expanded', 'false');
	editBtn.addEventListener('click', () => {
		edit.hidden = !edit.hidden;
		editBtn.setAttribute('aria-expanded', String(!edit.hidden));
	});
	const retry = node('button', { type: 'button', className: 'ml-btn', textContent: 'Publish' });
	retry.addEventListener('click', () => act(retry, () => send(`${url}/publish`, 'POST')));
	const del = node('button', { type: 'button', className: 'ml-btn', textContent: 'Delete' });
	del.addEventListener('click', () => {
		if (del.dataset.sure) return act(del, () => send(url, 'DELETE'));
		del.dataset.sure = '1';
		del.textContent = 'Delete for good?';
		setTimeout(() => {
			delete del.dataset.sure;
			del.textContent = 'Delete';
		}, 5000);
	});

	const img = node('img', { src: (m.status === 'live' && m.thumb_url) || '', alt: '', width: 72, height: 72 });
	if (!img.getAttribute('src')) img.style.visibility = 'hidden';
	const stats = m.status === 'live' ? `${m.likes} likes, ${m.downloads} downloads` : m.status_note || '';
	return node(
		'li',
		{},
		node(
			'div',
			{ className: 'ml-list-row' },
			img,
			node(
				'div',
				{},
				m.status === 'blocked' ? node('strong', { textContent: m.title }) : node('a', { href: `/models/${m.id}`, textContent: m.title }),
				node('p', { className: 'ml-note', textContent: [STATUS[m.status], priceLabel(m), stats].filter(Boolean).join(' · ') }),
				m.preview_close && m.access !== 'free'
					? node('p', { className: 'ml-note', textContent: 'This shape is simple, so the preview people see is close to the real thing.' })
					: null,
				m.access === 'paid' && !account.can_be_paid
					? node('p', { className: 'ml-note' }, 'Nobody can buy it until you ', node('a', { href: '/dashboard/monetize', textContent: 'add a wallet' }), '.')
					: null,
			),
			node('div', { className: 'ml-actions' }, ['draft', 'held'].includes(m.status) ? retry : null, open ? editBtn : null, open ? del : null),
		),
		error,
		edit,
	);
}

async function load() {
	try {
		const out = await get('/api/model-listings?mine=1');
		account = out;
		if (!form) newForm();
		$('ml-selling').replaceChildren(...(out.listings.length ? out.listings.map(row) : [node('li', { className: 'ml-note', textContent: 'Nothing yet. Add your first model above.' })]));
		$('ml-bought').replaceChildren(...(out.purchases.length ? out.purchases.map(listingCard) : [node('li', { className: 'ml-note', textContent: 'Models you buy show up here.' })]));
		$('ml-status').textContent = '';
		$('ml-mine').hidden = false;
	} catch (err) {
		$('ml-status').replaceChildren(err.message, ...(err.status === 401 ? [' ', node('a', { href: loginUrl(), textContent: 'Sign in' })] : []));
	}
}

$('ml-new').addEventListener('submit', publish);
$('ml-file').addEventListener('change', (e) => e.target.files[0] && pick(e.target.files[0]));
const drop = $('ml-drop');
for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) {
	drop.addEventListener(type, (e) => {
		e.preventDefault();
		drop.classList.toggle('is-over', type === 'dragenter' || type === 'dragover');
		if (type === 'drop' && e.dataTransfer.files[0]) pick(e.dataTransfer.files[0]);
	});
}
load();
