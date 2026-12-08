// Domain suggestions for a project name: the cheapest available names across
// popular TLDs, each linking into /domains to register. Mounted on coin pages.
//
// Every lookup spends the registrar's daily request quota, and most coin page
// views never scroll down to this panel. The live check therefore waits until
// the panel is about to enter the viewport; until then it shows a quiet
// placeholder with a link to the full search.

import { domainsApi, esc, fmtUsd } from './api.js';

const title = (label) => `<h2 class="dm-sug-title">Domains for ${esc(label)}</h2>`;
const searchHref = (label) => `/domains?q=${encodeURIComponent(label)}`;

async function load(el, label) {
	el.innerHTML = `${title(label)}<p class="dm-sug-note" aria-live="polite">Checking availability…</p>`;
	try {
		const out = await domainsApi.suggest(label);
		const picks = out.results || [];
		if (!picks.length) {
			el.innerHTML = `${title(label)}<p class="dm-sug-note">No available names found for this project. <a href="${searchHref(label)}">Search other names</a>.</p>`;
			return;
		}
		el.innerHTML = `${title(label)}
			<ul class="dm-sug-list">${picks
				.map(
					(r) => `<li><a class="dm-sug-chip" href="/domains?domain=${encodeURIComponent(r.domain)}"><span>${esc(r.domain)}</span><b>${fmtUsd(r.registrationUsd)}/yr</b></a></li>`,
				)
				.join('')}</ul>
			<p class="dm-sug-note">Live registrar availability. <a href="${searchHref(label)}">See all results</a>.</p>`;
	} catch (e) {
		el.innerHTML = `${title(label)}<p class="dm-sug-note">${esc(e.message)} <a href="${searchHref(label)}">Try the domain search</a>.</p>`;
	}
}

export function mountDomainSuggestions(el, name) {
	const label = String(name || '').trim();
	if (!el || !label) return Promise.resolve();
	if (typeof IntersectionObserver !== 'function') return load(el, label);
	el.innerHTML = `${title(label)}<p class="dm-sug-note">Available names load as you scroll here. <a href="${searchHref(label)}">Search now</a>.</p>`;
	return new Promise((resolve) => {
		const io = new IntersectionObserver(
			(entries, observer) => {
				if (!entries.some((e) => e.isIntersecting)) return;
				observer.disconnect();
				load(el, label).then(resolve);
			},
			{ rootMargin: '200px 0px' },
		);
		io.observe(el);
	});
}
