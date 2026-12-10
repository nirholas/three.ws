// Developer ecosystem lookups: GitHub, npm, PyPI, Hugging Face, Docker Hub,
// Stack Overflow and Hacker News. All keyless. GitHub alone takes an optional
// token (GITHUB_TOKEN), which lifts its anonymous 60 requests/hour per address.

import { getJson, PublicDataInputError, text, int, clip, plain } from './http.js';

function githubHeaders() {
	const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
	return {
		accept: 'application/vnd.github+json',
		'x-github-api-version': '2022-11-28',
		...(token ? { authorization: `Bearer ${token}` } : {}),
	};
}

const GITHUB_SLUG_RE = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/;

/** "owner/name", or a github.com URL, to [owner, name]. */
function parseRepo(value) {
	const raw = text(value, 300)
		.replace(/^https?:\/\/(www\.)?github\.com\//i, '')
		.replace(/\.git$/i, '')
		.replace(/[?#].*$/, '')
		.split('/')
		.slice(0, 2)
		.join('/');
	const m = GITHUB_SLUG_RE.exec(raw);
	if (!m) throw new PublicDataInputError('repo must be "owner/name" or a github.com URL, for example "nodejs/node"');
	return [m[1], m[2]];
}

export const githubRepo = {
	name: 'github_repo',
	title: 'GitHub repository lookup',
	vendor: 'GitHub',
	hosts: ['api.github.com'],
	summary: 'Stars, forks, open issues, language, license, last push and the latest release of any public repository.',
	description:
		'Look up a public GitHub repository: description, stars, forks, open issues, main language, license, topics, last push and the latest release. Use this when someone asks how popular, active or current an open-source project is, or which version it is on.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['repo'],
		properties: {
			repo: { type: 'string', description: 'Repository as "owner/name" (for example "nodejs/node") or its github.com URL.' },
		},
	},
	async run(args) {
		const [owner, name] = parseRepo(args?.repo);
		const base = `https://api.github.com/repos/${owner}/${name}`;
		const headers = githubHeaders();
		const [repo, release] = await Promise.all([
			getJson(base, { name: 'github:repos', headers }),
			// The latest release is a bonus: most repositories have none, and a rate
			// limit on this second call must not cost the caller the repository.
			getJson(`${base}/releases/latest`, { name: 'github:releases', headers }).catch(() => null),
		]);
		if (repo.status !== 200 || !repo.data?.full_name) return { found: false, repo: `${owner}/${name}` };
		const d = repo.data;
		const r = release?.status === 200 ? release.data : null;
		return {
			found: true,
			repo: d.full_name,
			description: d.description || '',
			stars: d.stargazers_count,
			forks: d.forks_count,
			openIssues: d.open_issues_count,
			language: d.language || null,
			license: d.license?.spdx_id && d.license.spdx_id !== 'NOASSERTION' ? d.license.spdx_id : d.license?.name || null,
			topics: (d.topics || []).slice(0, 12),
			defaultBranch: d.default_branch,
			createdAt: d.created_at,
			lastPushAt: d.pushed_at,
			archived: Boolean(d.archived),
			homepage: d.homepage || null,
			url: d.html_url,
			latestRelease: r ? { tag: r.tag_name, name: r.name || r.tag_name, publishedAt: r.published_at, url: r.html_url } : null,
			source: 'GitHub REST API',
		};
	},
};

export const githubSearch = {
	name: 'github_search',
	title: 'GitHub repository search',
	vendor: 'GitHub',
	hosts: ['api.github.com'],
	summary: 'Search public repositories by keyword and GitHub search qualifiers, ranked by best match or stars.',
	description:
		'Search public GitHub repositories. The query accepts GitHub qualifiers such as "language:rust", "topic:mcp" or "stars:>1000". Returns each match with its description, stars, language and last update. Use this when someone wants to find open-source projects for a task, or the most starred repositories on a topic.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['query'],
		properties: {
			query: { type: 'string', description: 'Keywords, optionally with GitHub qualifiers, for example "vector database language:go".' },
			sort: { type: 'string', enum: ['best-match', 'stars', 'updated'], description: 'Ranking. Defaults to best-match.' },
			limit: { type: 'integer', description: 'How many repositories to return, 1 to 10. Defaults to 5.' },
		},
	},
	async run(args) {
		const query = text(args?.query, 256);
		if (!query) throw new PublicDataInputError('query is required');
		const limit = int(args?.limit, 5, 1, 10);
		const sort = args?.sort === 'stars' || args?.sort === 'updated' ? `&sort=${args.sort}&order=desc` : '';
		const { status, data } = await getJson(
			`https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=${limit}${sort}`,
			{ name: 'github:search', headers: githubHeaders() },
		);
		if (status !== 200) throw new PublicDataInputError(`GitHub could not parse that query: ${clip(data?.message || 'invalid search', 160)}`);
		return {
			query,
			total: data.total_count ?? 0,
			results: (data.items || []).slice(0, limit).map((d) => ({
				repo: d.full_name,
				description: clip(d.description || '', 240),
				stars: d.stargazers_count,
				language: d.language || null,
				lastPushAt: d.pushed_at,
				url: d.html_url,
			})),
			source: 'GitHub REST API',
		};
	},
};

const NPM_NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

export const npmPackage = {
	name: 'npm_package',
	title: 'npm package lookup',
	vendor: 'npm',
	hosts: ['registry.npmjs.org', 'api.npmjs.org'],
	summary: 'Latest version, license, dependency count and last-week downloads of any package on the npm registry.',
	description:
		'Look up a package on the npm registry: latest version, description, license, repository, dependency count, whether it is deprecated, and downloads over the last week. Use this when someone asks which version of a JavaScript package is current, how widely it is used, or whether it is still maintained.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['name'],
		properties: {
			name: { type: 'string', description: 'Package name, for example "express" or "@solana/web3.js".' },
		},
	},
	async run(args) {
		const name = text(args?.name, 214).toLowerCase();
		if (!NPM_NAME_RE.test(name)) throw new PublicDataInputError('name must be a valid npm package name, for example "express" or "@scope/pkg"');
		const path = name.startsWith('@') ? name.replace('/', '%2F') : name;
		const [pkg, downloads] = await Promise.all([
			getJson(`https://registry.npmjs.org/${path}/latest`, { name: 'npm:registry' }),
			getJson(`https://api.npmjs.org/downloads/point/last-week/${name}`, { name: 'npm:downloads' }).catch(() => null),
		]);
		if (pkg.status !== 200 || !pkg.data?.version) return { found: false, name };
		const d = pkg.data;
		const repository = typeof d.repository === 'string' ? d.repository : d.repository?.url || null;
		return {
			found: true,
			name: d.name,
			version: d.version,
			description: d.description || '',
			license: typeof d.license === 'string' ? d.license : d.license?.type || null,
			homepage: d.homepage || null,
			repository: repository ? repository.replace(/^git\+/, '').replace(/\.git$/, '') : null,
			dependencies: Object.keys(d.dependencies || {}).length,
			deprecated: d.deprecated ? clip(d.deprecated, 240) : null,
			weeklyDownloads: downloads?.status === 200 ? (downloads.data?.downloads ?? null) : null,
			url: `https://www.npmjs.com/package/${d.name}`,
			source: 'npm registry',
		};
	},
};

const PYPI_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;

export const pypiPackage = {
	name: 'pypi_package',
	title: 'PyPI package lookup',
	vendor: 'Python Package Index',
	hosts: ['pypi.org'],
	summary: 'Latest version, summary, license, Python requirement and release date of any package on PyPI.',
	description:
		'Look up a Python package on PyPI: latest version, summary, license, required Python version, project links and when the latest release was uploaded. Use this when someone asks which version of a Python package is current or what it needs to run.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['name'],
		properties: {
			name: { type: 'string', description: 'Package name, for example "requests".' },
		},
	},
	async run(args) {
		const name = text(args?.name, 120);
		if (!PYPI_NAME_RE.test(name)) throw new PublicDataInputError('name must be a valid PyPI project name, for example "requests"');
		const { status, data } = await getJson(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, { name: 'pypi:json' });
		if (status !== 200 || !data?.info?.version) return { found: false, name };
		const i = data.info;
		const links = i.project_urls || {};
		return {
			found: true,
			name: i.name,
			version: i.version,
			summary: i.summary || '',
			license: i.license_expression || (i.license ? clip(i.license, 80) : null),
			requiresPython: i.requires_python || null,
			homepage: i.home_page || links.Homepage || links.Documentation || null,
			repository: links.Source || links.Repository || links['Source Code'] || null,
			releasedAt: data.urls?.[0]?.upload_time_iso_8601 || null,
			yanked: Boolean(i.yanked),
			url: `https://pypi.org/project/${i.name}/`,
			source: 'PyPI JSON API',
		};
	},
};

export const huggingfaceModels = {
	name: 'huggingface_models',
	title: 'Hugging Face model search',
	vendor: 'Hugging Face',
	hosts: ['huggingface.co'],
	summary: 'Search the Hugging Face Hub for models, ranked by downloads, with task, library and likes.',
	description:
		'Search models on the Hugging Face Hub, most downloaded first. Returns each model id with its task, library, downloads and likes. Use this when someone asks which open models exist for a task such as speech recognition or text embeddings, or how popular a given model is.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['query'],
		properties: {
			query: { type: 'string', description: 'Model name or keywords, for example "whisper" or "sentence embeddings".' },
			task: { type: 'string', description: 'Optional Hub task filter, for example "text-generation" or "automatic-speech-recognition".' },
			limit: { type: 'integer', description: 'How many models to return, 1 to 10. Defaults to 5.' },
		},
	},
	async run(args) {
		const query = text(args?.query, 120);
		if (!query) throw new PublicDataInputError('query is required');
		const limit = int(args?.limit, 5, 1, 10);
		const task = text(args?.task, 60).toLowerCase();
		if (task && !/^[a-z0-9-]+$/.test(task)) throw new PublicDataInputError('task must be a Hub task id such as "text-generation"');
		const url =
			`https://huggingface.co/api/models?search=${encodeURIComponent(query)}&sort=downloads&direction=-1&limit=${limit}` +
			(task ? `&pipeline_tag=${task}` : '');
		const { status, data } = await getJson(url, { name: 'huggingface:models' });
		const rows = status === 200 && Array.isArray(data) ? data : [];
		return {
			query,
			task: task || null,
			results: rows.slice(0, limit).map((m) => ({
				id: m.id,
				task: m.pipeline_tag || null,
				library: m.library_name || null,
				downloads: m.downloads ?? null,
				likes: m.likes ?? null,
				url: `https://huggingface.co/${m.id}`,
			})),
			source: 'Hugging Face Hub API',
		};
	},
};

const DOCKER_PART_RE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

export const dockerImage = {
	name: 'docker_image',
	title: 'Docker Hub image lookup',
	vendor: 'Docker',
	hosts: ['hub.docker.com'],
	summary: 'Pull count, stars, last update and the most recently pushed tags of any public image on Docker Hub.',
	description:
		'Look up a public image on Docker Hub: description, total pulls, stars, last update and the most recently pushed tags with size and architectures. Use this when someone asks which tags an image offers, how recently it was updated, or whether it is an official image.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['image'],
		properties: {
			image: { type: 'string', description: 'Image name, for example "nginx" or "grafana/grafana". A tag suffix is ignored.' },
		},
	},
	async run(args) {
		const raw = text(args?.image, 200)
			.toLowerCase()
			.replace(/^docker\.io\//, '')
			.replace(/[:@].*$/, '');
		const parts = raw.split('/');
		const [namespace, name] = parts.length === 1 ? ['library', parts[0]] : parts;
		if (parts.length > 2 || !DOCKER_PART_RE.test(namespace || '') || !DOCKER_PART_RE.test(name || '')) {
			throw new PublicDataInputError('image must be a Docker Hub image such as "nginx" or "grafana/grafana"');
		}
		const base = `https://hub.docker.com/v2/repositories/${namespace}/${name}`;
		const [repo, tags] = await Promise.all([
			getJson(`${base}/`, { name: 'dockerhub:repo' }),
			getJson(`${base}/tags?page_size=5&ordering=last_updated`, { name: 'dockerhub:tags' }).catch(() => null),
		]);
		const image = namespace === 'library' ? name : `${namespace}/${name}`;
		if (repo.status !== 200 || !repo.data?.name) return { found: false, image };
		const d = repo.data;
		return {
			found: true,
			image,
			official: namespace === 'library',
			description: d.description || '',
			pulls: d.pull_count,
			stars: d.star_count,
			lastUpdated: d.last_updated,
			totalTags: tags?.status === 200 ? (tags.data?.count ?? null) : null,
			recentTags:
				tags?.status === 200
					? (tags.data?.results || []).map((t) => ({
							tag: t.name,
							pushedAt: t.last_updated,
							sizeBytes: t.full_size ?? null,
							architectures: [...new Set((t.images || []).map((i) => i.architecture).filter((a) => a && a !== 'unknown'))],
						}))
					: [],
			url: namespace === 'library' ? `https://hub.docker.com/_/${name}` : `https://hub.docker.com/r/${namespace}/${name}`,
			source: 'Docker Hub API',
		};
	},
};

export const stackOverflowSearch = {
	name: 'stack_overflow_search',
	title: 'Stack Overflow search',
	vendor: 'Stack Overflow',
	hosts: ['api.stackexchange.com'],
	summary: 'Search Stack Overflow questions by relevance, with score, answer count and whether an answer was accepted.',
	description:
		'Search Stack Overflow questions. Returns the most relevant questions with score, answer count, whether one was accepted, tags and a link. Use this when someone hits a programming error or asks how to do something in code and an existing answer is likely.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['query'],
		properties: {
			query: { type: 'string', description: 'The error message or question in plain words.' },
			tag: { type: 'string', description: 'Optional tag to restrict to, for example "python" or "reactjs".' },
			limit: { type: 'integer', description: 'How many questions to return, 1 to 10. Defaults to 5.' },
		},
	},
	async run(args) {
		const query = text(args?.query, 240);
		if (!query) throw new PublicDataInputError('query is required');
		const limit = int(args?.limit, 5, 1, 10);
		const tag = text(args?.tag, 40).toLowerCase();
		if (tag && !/^[a-z0-9.#+-]+$/.test(tag)) throw new PublicDataInputError('tag must be a single Stack Overflow tag such as "python"');
		const url =
			`https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=${limit}` +
			`&q=${encodeURIComponent(query)}${tag ? `&tagged=${encodeURIComponent(tag)}` : ''}`;
		const { status, data } = await getJson(url, { name: 'stackexchange:search' });
		if (status !== 200) throw new PublicDataInputError(`Stack Overflow rejected that search: ${clip(data?.error_message || 'invalid request', 160)}`);
		return {
			query,
			tag: tag || null,
			results: (data.items || []).slice(0, limit).map((q) => ({
				title: plain(q.title),
				url: q.link,
				score: q.score,
				answers: q.answer_count,
				hasAcceptedAnswer: Boolean(q.accepted_answer_id),
				tags: q.tags || [],
				askedAt: q.creation_date ? new Date(q.creation_date * 1000).toISOString() : null,
			})),
			source: 'Stack Exchange API',
		};
	},
};

export const hackerNews = {
	name: 'hacker_news',
	title: 'Hacker News stories',
	vendor: 'Hacker News',
	hosts: ['hn.algolia.com'],
	summary: 'The current Hacker News front page, or a search across every story, with points and comment counts.',
	description:
		'Read Hacker News. With no query it returns the current front page; with a query it searches every story. Each result has points, comment count, the linked URL and the discussion link. Use this when someone asks what the tech community is talking about today, or how a launch or topic was received.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		properties: {
			query: { type: 'string', description: 'Keywords to search stories for. Omit for the current front page.' },
			sort: { type: 'string', enum: ['relevance', 'newest'], description: 'Search ranking. Defaults to relevance. Ignored for the front page.' },
			limit: { type: 'integer', description: 'How many stories to return, 1 to 15. Defaults to 8.' },
		},
	},
	async run(args) {
		const query = text(args?.query, 200);
		const limit = int(args?.limit, 8, 1, 15);
		const endpoint = query && args?.sort === 'newest' ? 'search_by_date' : 'search';
		const url = query
			? `https://hn.algolia.com/api/v1/${endpoint}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=${limit}`
			: `https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=${limit}`;
		const { status, data } = await getJson(url, { name: 'hackernews:algolia' });
		const hits = status === 200 ? data?.hits || [] : [];
		return {
			mode: query ? 'search' : 'front_page',
			query: query || null,
			results: hits.slice(0, limit).map((h) => ({
				title: h.title,
				url: h.url || null,
				points: h.points ?? 0,
				comments: h.num_comments ?? 0,
				author: h.author,
				postedAt: h.created_at,
				discussion: `https://news.ycombinator.com/item?id=${h.objectID}`,
			})),
			source: 'Hacker News Search API',
		};
	},
};

export const developerTools = [githubRepo, githubSearch, npmPackage, pypiPackage, huggingfaceModels, dockerImage, stackOverflowSearch, hackerNews];
