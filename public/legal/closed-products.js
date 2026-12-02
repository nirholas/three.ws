// Renders /legal/closed-products from GET /api/compliance/closed-products.
(function () {
	var list = document.getElementById('closed-list');
	var meta = document.getElementById('closed-meta');

	function el(tag, text, cls) {
		var n = document.createElement(tag);
		if (text != null) n.textContent = text;
		if (cls) n.className = cls;
		return n;
	}

	function row(label, value) {
		var f = document.createDocumentFragment();
		f.appendChild(el('dt', label));
		f.appendChild(el('dd', value));
		return f;
	}

	function render(data) {
		var ul = el('ul', null, 'products');
		data.products.forEach(function (p) {
			var li = el('li', null, 'product');
			li.appendChild(el('h2', p.title));
			var dl = el('dl');
			dl.appendChild(row('Why it closed', p.why));
			dl.appendChild(row('What still works', p.stillOpen));
			li.appendChild(dl);
			if (p.page) {
				var a = el('a', 'Open ' + p.title.toLowerCase() + ' to take money out', 'go');
				a.href = p.page;
				li.appendChild(a);
			}
			ul.appendChild(li);
		});
		list.replaceChildren(ul);
		if (data.closed_on) meta.textContent = 'Closed on ' + data.closed_on + '. These money features no longer take new money.';
		list.setAttribute('aria-busy', 'false');
	}

	function fail() {
		var box = el('div', null, 'err');
		box.setAttribute('role', 'alert');
		box.appendChild(el('p', 'The list could not be loaded. Check your connection and try again. Your ability to take money out of any product is not affected.'));
		var b = el('button', 'Try again');
		b.type = 'button';
		b.addEventListener('click', load);
		box.appendChild(b);
		list.replaceChildren(box);
		list.setAttribute('aria-busy', 'false');
		b.focus();
	}

	function load() {
		list.setAttribute('aria-busy', 'true');
		list.replaceChildren(el('div', null, 'skeleton'));
		fetch('/api/compliance/closed-products', { headers: { accept: 'application/json' } })
			.then(function (r) {
				if (!r.ok) throw new Error('http ' + r.status);
				return r.json();
			})
			.then(render, fail);
	}

	load();
})();
