'use strict';

// What the live run keeps of each response before it is written to
// test/fixtures/live-run.json. The app's own output stays the same; the
// recording just leaves out what the app never reads and what has no place in
// a committed fixture:
//
// - Every response: Forge's manage_token, the credential that can take a
//   generated model down. The app never reads it.
// - Every string: an en or em dash becomes a comma (the repo bans both
//   characters, and the starter agent's persona on production has one).
// - /api/v1/me: the key's id (the key itself is never in a response).
// - /api/v1/models: only the fields the language model dropdown reads.
// - /api/v1/strategies: id, name and summary, and only the presets whose
//   summary names no coin, chain or token. The dropdown shows whatever the
//   account's presets are at run time; the fixture needs only a few.

const COIN_WORDS = /\b(sol|solana|tokens?|launch(es)?|graduations?|rug|market-cap)\b/i;

const minimizers = [
	{
		path: '/api/v1/me',
		apply: (body) => {
			if (!body || !body.data || !body.data.auth) return body;
			return { ...body, data: { ...body.data, auth: { ...body.data.auth, apiKeyId: null } } };
		},
	},
	{
		path: '/api/v1/models',
		apply: (body) => ({
			agent_models: (body.agent_models || []).map(({ id, label, family, tools, available, free }) => ({ id, label, family, tools, available, free })),
		}),
	},
	{
		path: '/api/v1/strategies',
		apply: (body) => ({
			data: (body.data || []).filter((s) => !COIN_WORDS.test(`${s.name} ${s.summary}`)).map(({ id, name, summary }) => ({ id, name, summary })),
		}),
	},
];

const SECRET_KEYS = new Set(['manage_token']);

const withoutSecrets = (value) => {
	if (typeof value === 'string') return value.replace(/\s*[\u2013\u2014]\s*/g, ', ');
	if (Array.isArray(value)) return value.map(withoutSecrets);
	if (!value || typeof value !== 'object') return value;
	return Object.fromEntries(Object.entries(value).filter(([k]) => !SECRET_KEYS.has(k)).map(([k, v]) => [k, withoutSecrets(v)]));
};

// The path rules apply to successful JSON responses; errors are kept as they
// came, less any secret.
const minimize = (url, status, body) => {
	if (!body || typeof body !== 'object') return body;
	const clean = withoutSecrets(body);
	if (status >= 400) return clean;
	const { pathname } = new URL(url);
	const rule = minimizers.find((m) => m.path === pathname);
	return rule ? rule.apply(clean) : clean;
};

module.exports = { minimize, COIN_WORDS };
