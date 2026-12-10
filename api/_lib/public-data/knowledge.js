// Reference and science lookups: Wikipedia, PubMed (US National Library of
// Medicine), drug labels (US FDA) and the NASA image library. All keyless.

import { getJson, PublicDataInputError, CONTACT, text, int, clip, plain } from './http.js';

const WIKI_LANG_RE = /^[a-z]{2,3}(?:-[a-z]{2,10})?$/;

export const wikipedia = {
	name: 'wikipedia',
	title: 'Wikipedia lookup',
	vendor: 'Wikipedia',
	hosts: ['wikipedia.org'],
	summary: 'The lead summary of the best-matching Wikipedia article, plus the other close matches, in any language edition.',
	description:
		'Look something up on Wikipedia. Returns the lead summary of the best-matching article with its link and last edit time, plus the titles of other close matches. Use this when someone asks who or what something is and an encyclopedia summary answers it. It is not a source for news from the last few days.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['query'],
		properties: {
			query: { type: 'string', description: 'The topic, person, place or thing to look up.' },
			language: { type: 'string', description: 'Wikipedia language code, for example "en", "es" or "ja". Defaults to "en".' },
		},
	},
	async run(args) {
		const query = text(args?.query, 200);
		if (!query) throw new PublicDataInputError('query is required');
		const language = text(args?.language, 14).toLowerCase() || 'en';
		if (!WIKI_LANG_RE.test(language)) throw new PublicDataInputError('language must be a Wikipedia language code such as "en"');
		const base = `https://${language}.wikipedia.org`;
		const search = await getJson(`${base}/w/rest.php/v1/search/page?q=${encodeURIComponent(query)}&limit=5`, { name: 'wikipedia:search' });
		const pages = search.status === 200 ? search.data?.pages || [] : [];
		if (!pages.length) return { found: false, query, language };
		const top = pages[0];
		const summary = await getJson(`${base}/api/rest_v1/page/summary/${encodeURIComponent(top.key)}`, { name: 'wikipedia:summary' }).catch(
			() => null,
		);
		const s = summary?.status === 200 ? summary.data : null;
		return {
			found: true,
			query,
			language,
			title: s?.title || top.title,
			description: s?.description || top.description || null,
			summary: clip(s?.extract || plain(top.excerpt || ''), 1_600),
			disambiguation: s?.type === 'disambiguation',
			lastEdited: s?.timestamp || null,
			url: s?.content_urls?.desktop?.page || `${base}/wiki/${encodeURIComponent(top.key)}`,
			otherMatches: pages.slice(1).map((p) => ({
				title: p.title,
				description: p.description || null,
				url: `${base}/wiki/${encodeURIComponent(p.key)}`,
			})),
			source: 'Wikipedia',
		};
	},
};

// NCBI asks every client to name itself with tool and email parameters, and
// allows three requests a second without an API key.
const NCBI_IDENT = `tool=three.ws&email=${encodeURIComponent(CONTACT)}`;
const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';

export const pubmedSearch = {
	name: 'pubmed_search',
	title: 'PubMed literature search',
	vendor: 'US National Library of Medicine',
	hosts: ['eutils.ncbi.nlm.nih.gov'],
	summary: 'Search 37 million biomedical papers on PubMed, with journal, date, authors, article type and DOI for each.',
	description:
		'Search PubMed, the US National Library of Medicine index of biomedical and life-science papers. Returns the matching papers with title, journal, publication date, first authors, article type, DOI and a PubMed link. Use this when someone asks what the medical or biological research says about a question, or wants the study behind a health claim.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['query'],
		properties: {
			query: { type: 'string', description: 'Search terms. PubMed field tags such as "[Title]" and boolean operators are accepted.' },
			sort: { type: 'string', enum: ['relevance', 'newest'], description: 'Ranking. Defaults to relevance.' },
			limit: { type: 'integer', description: 'How many papers to return, 1 to 10. Defaults to 5.' },
		},
	},
	async run(args) {
		const query = text(args?.query, 300);
		if (!query) throw new PublicDataInputError('query is required');
		const limit = int(args?.limit, 5, 1, 10);
		const sort = args?.sort === 'newest' ? 'pub_date' : 'relevance';
		const search = await getJson(
			`${EUTILS}/esearch.fcgi?db=pubmed&retmode=json&retmax=${limit}&sort=${sort}&term=${encodeURIComponent(query)}&${NCBI_IDENT}`,
			{ name: 'pubmed:esearch' },
		);
		const found = search.status === 200 ? search.data?.esearchresult : null;
		const ids = (found?.idlist || []).slice(0, limit);
		const total = Number(found?.count) || 0;
		if (!ids.length) return { query, total, results: [], source: 'PubMed' };
		const summary = await getJson(`${EUTILS}/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}&${NCBI_IDENT}`, { name: 'pubmed:esummary' });
		const byId = summary.status === 200 ? summary.data?.result || {} : {};
		return {
			query,
			total,
			results: ids
				.map((id) => byId[id])
				.filter((p) => p && p.title)
				.map((p) => {
					const authors = (p.authors || []).map((a) => a.name);
					return {
						pmid: p.uid,
						title: plain(p.title),
						journal: p.fulljournalname || p.source || null,
						published: p.pubdate || null,
						authors: authors.length > 4 ? [...authors.slice(0, 3), `and ${authors.length - 3} more`] : authors,
						types: (p.pubtype || []).slice(0, 4),
						doi: (p.articleids || []).find((a) => a.idtype === 'doi')?.value || null,
						url: `https://pubmed.ncbi.nlm.nih.gov/${p.uid}/`,
					};
				}),
			source: 'PubMed',
		};
	},
};

function labelSection(value, max = 700) {
	const joined = Array.isArray(value) ? value.join(' ') : value;
	return joined ? clip(joined, max) : null;
}

function labelDate(value) {
	const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(value || ''));
	return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export const drugLabel = {
	name: 'drug_label',
	title: 'FDA drug label lookup',
	vendor: 'US Food and Drug Administration',
	hosts: ['api.fda.gov'],
	summary: 'The official FDA label for a medicine by brand or generic name: what it is for, active ingredient, dosage and warnings.',
	description:
		'Look up the official US FDA label for a medicine by brand or generic name through openFDA. Returns the manufacturer, active ingredient, what it is used for, dosage directions and warnings as written on the label. Use this when someone asks what a medicine is for, what is in it, or what its label warns about. This is label text for reference and does not replace a doctor or pharmacist.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['name'],
		properties: {
			name: { type: 'string', description: 'Brand or generic drug name, for example "Advil" or "ibuprofen".' },
		},
	},
	async run(args) {
		// Quotes and Lucene operators are stripped so the name is always one phrase.
		const name = text(args?.name, 80)
			.replace(/[^\p{L}\p{N} .'-]/gu, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		if (name.length < 2) throw new PublicDataInputError('name must be a brand or generic drug name');
		const phrase = encodeURIComponent(`"${name}"`);
		const { status, data } = await getJson(
			`https://api.fda.gov/drug/label.json?search=openfda.brand_name:${phrase}+openfda.generic_name:${phrase}&limit=1`,
			{ name: 'openfda:label' },
		);
		const label = status === 200 ? data?.results?.[0] : null;
		if (!label) return { found: false, name };
		const o = label.openfda || {};
		return {
			found: true,
			name,
			brandNames: (o.brand_name || []).slice(0, 4),
			genericNames: (o.generic_name || []).slice(0, 4),
			manufacturer: o.manufacturer_name?.[0] || null,
			productType: o.product_type?.[0] || null,
			routes: o.route || [],
			activeIngredient: labelSection(label.active_ingredient, 300),
			purpose: labelSection(label.purpose, 300),
			usedFor: labelSection(label.indications_and_usage),
			dosage: labelSection(label.dosage_and_administration),
			warnings: labelSection(label.boxed_warning || label.warnings, 900),
			doNotUse: labelSection(label.do_not_use || label.contraindications, 500),
			labelUpdated: labelDate(label.effective_time),
			matchingLabels: data.meta?.results?.total ?? 1,
			notice: 'FDA label text for reference only. It is not medical advice; a doctor or pharmacist decides what is right for a person.',
			source: 'openFDA drug labeling',
		};
	},
};

export const nasaImages = {
	name: 'nasa_images',
	title: 'NASA image library search',
	vendor: 'NASA',
	hosts: ['images-api.nasa.gov'],
	summary: 'Search the NASA image and video library and get public-domain photos with title, date, center and a direct image link.',
	description:
		'Search the NASA Image and Video Library. Returns matching photos with title, date taken, NASA center, a short description, a direct image URL and the library page. Use this when someone wants a real photograph of a mission, spacecraft, planet, astronaut or space event.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['query'],
		properties: {
			query: { type: 'string', description: 'What to look for, for example "Apollo 11 launch" or "Saturn rings".' },
			year_start: { type: 'integer', description: 'Only images from this year or later.' },
			year_end: { type: 'integer', description: 'Only images from this year or earlier.' },
			limit: { type: 'integer', description: 'How many images to return, 1 to 10. Defaults to 5.' },
		},
	},
	async run(args) {
		const query = text(args?.query, 200);
		if (!query) throw new PublicDataInputError('query is required');
		const limit = int(args?.limit, 5, 1, 10);
		const thisYear = new Date().getUTCFullYear();
		const yearStart = int(args?.year_start, 0, 1900, thisYear);
		const yearEnd = int(args?.year_end, 0, 1900, thisYear);
		if (yearStart && yearEnd && yearStart > yearEnd) throw new PublicDataInputError('year_start must not be after year_end');
		const url =
			`https://images-api.nasa.gov/search?media_type=image&page_size=${limit}&q=${encodeURIComponent(query)}` +
			(yearStart ? `&year_start=${yearStart}` : '') +
			(yearEnd ? `&year_end=${yearEnd}` : '');
		const { status, data } = await getJson(url, { name: 'nasa:images' });
		const collection = status === 200 ? data?.collection : null;
		return {
			query,
			total: collection?.metadata?.total_hits ?? 0,
			results: (collection?.items || []).slice(0, limit).map((item) => {
				const d = item.data?.[0] || {};
				return {
					title: d.title || '',
					takenAt: d.date_created || null,
					center: d.center || null,
					description: clip(plain(d.description || ''), 280),
					image: (item.links || []).find((l) => l.render === 'image')?.href || null,
					url: d.nasa_id ? `https://images.nasa.gov/details/${encodeURIComponent(d.nasa_id)}` : null,
				};
			}),
			license: 'NASA imagery is generally public domain; check the item page for exceptions.',
			source: 'NASA Image and Video Library',
		};
	},
};

export const knowledgeTools = [wikipedia, pubmedSearch, drugLabel, nasaImages];
