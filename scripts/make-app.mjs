#!/usr/bin/env node
// Push the three.ws Make custom app (integrations/make/app.mjs) to Make through
// the Custom Apps API, or export it as section files.
//
//   node scripts/make-app.mjs push [--dry-run]
//   node scripts/make-app.mjs export <dir>
//
// push reads MAKE_API_TOKEN (scopes sdk-apps:read and sdk-apps:write), MAKE_ZONE
// (eu1, eu2, us1 or us2; default eu1) and optional MAKE_APP_NAME (an app that
// already exists). It is idempotent: the app, connection, webhook, RPCs and
// modules are created when missing and updated in place otherwise, then every
// section, the groups, the icon and the in-app readme are written. It never
// makes modules visible and never requests review; those are the owner's steps
// in integrations/make/SUBMITTING.md.
//
// Make generates the names of connections and webhooks. The definition calls
// them `threews` and `threewsevents`; push maps every reference to whatever
// name Make returns.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import def from '../integrations/make/app.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAKE_DIR = join(ROOT, 'integrations/make');
const ICON = join(MAKE_DIR, 'icon.png');
const APP_README = join(MAKE_DIR, 'app-readme.md');
const ZONES = new Set(['eu1', 'eu2', 'us1', 'us2']);

const jsonc = (value) => `${JSON.stringify(value, null, '\t')}\n`;

/**
 * Module sections as Make stores them. Mappable parameters go in `expect`; an
 * instant trigger has none (its options live on the webhook), so it gets an
 * empty static `parameters` list.
 */
function moduleSections(m) {
	const s = { api: m.api, interface: m.interface, samples: m.samples ?? {} };
	if (m.typeId === 10) s.parameters = m.parameters ?? [];
	else s.expect = m.parameters ?? [];
	if (m.epoch) s.epoch = m.epoch;
	return s;
}

/** Every call push would make, in order, with names still symbolic. */
export function plan(definition = def) {
	const { connection, webhook, rpcs, modules, groups, base } = definition;
	return {
		connection: { type: connection.type, label: connection.label, sections: { api: connection.api, parameters: connection.parameters } },
		webhook: {
			type: webhook.type,
			label: webhook.label,
			sections: { api: webhook.api, parameters: webhook.parameters, attach: webhook.attach, detach: webhook.detach },
		},
		base,
		groups,
		rpcs: rpcs.map((r) => ({ name: r.name, label: r.label, sections: { api: r.api, parameters: r.parameters ?? [] } })),
		modules: modules.map((m) => ({
			meta: { name: m.name, typeId: m.typeId, label: m.label, description: m.description, crud: m.crud, webhook: m.webhook },
			sections: moduleSections(m),
		})),
	};
}

class MakeApi {
	constructor({ token, zone, dryRun }) {
		this.base = `https://${zone}.make.com/api/v2`;
		this.token = token;
		this.dryRun = dryRun;
		this.calls = 0;
	}

	async call(method, path, { json, body, contentType } = {}) {
		this.calls += 1;
		const payload = json !== undefined ? JSON.stringify(json) : body;
		const type = json !== undefined ? 'application/json' : contentType;
		if (this.dryRun) {
			const size = payload == null ? 0 : payload.length ?? payload.byteLength;
			console.log(`  ${method} ${path}${size ? ` (${size} bytes ${type})` : ''}`);
			return null;
		}
		const res = await fetch(`${this.base}${path}`, {
			method,
			headers: { authorization: `Token ${this.token}`, ...(type ? { 'content-type': type } : {}) },
			body: payload,
		});
		const text = await res.text();
		let data = text;
		try {
			data = text ? JSON.parse(text) : null;
		} catch {
			data = text;
		}
		if (!res.ok) {
			const detail = typeof data === 'object' && data ? data.message || data.detail || JSON.stringify(data) : text;
			throw new Error(`${method} ${path} answered ${res.status}: ${detail}`);
		}
		return data;
	}

	section(path, value) {
		return this.call('PUT', path, { body: jsonc(value), contentType: 'application/jsonc' });
	}
}

function required(name, what) {
	if (!name) throw new Error(`Make created the ${what} but returned no name; check the app in Make and run push again.`);
	return name;
}

function firstArray(data) {
	if (Array.isArray(data)) return data;
	if (data && typeof data === 'object') return Object.values(data).find(Array.isArray) || [];
	return [];
}

async function push({ dryRun }) {
	const token = process.env.MAKE_API_TOKEN || '';
	const zone = process.env.MAKE_ZONE || 'eu1';
	if (!dryRun && !token) throw new Error('Set MAKE_API_TOKEN to a Make API token with the sdk-apps:read and sdk-apps:write scopes.');
	if (!ZONES.has(zone)) throw new Error(`MAKE_ZONE must be one of ${[...ZONES].join(', ')}; got ${zone}.`);
	const api = new MakeApi({ token, zone, dryRun });
	const p = plan();
	const icon = readFileSync(ICON);
	const readme = readFileSync(APP_README, 'utf8');

	console.log(`${dryRun ? 'Planning' : 'Pushing'} the three.ws Make app to ${zone}.make.com`);

	// App.
	let appName = process.env.MAKE_APP_NAME || '';
	let version = 1;
	if (!appName && !dryRun) {
		const existing = firstArray(await api.call('GET', '/sdk/apps')).find((a) => a.label === def.app.label || a.name === def.app.name);
		if (existing) ({ name: appName, version = 1 } = existing);
	}
	if (appName) {
		if (!dryRun) {
			const got = await api.call('GET', `/sdk/apps/${appName}/${version}`);
			version = got?.app?.version ?? version;
		}
		await api.call('PATCH', `/sdk/apps/${appName}/${version}`, { json: { label: def.app.label, description: def.app.description, theme: def.app.theme, language: def.app.language } });
	} else {
		const created = await api.call('POST', '/sdk/apps', { json: { app: { ...def.app, version: 1 } } });
		appName = created?.app?.name || def.app.name;
		version = created?.app?.version ?? 1;
	}
	const v = `/sdk/apps/${appName}/${version}`;
	console.log(`app ${appName} v${version}`);

	await api.call('POST', `${v}/base`, { body: jsonc(p.base), contentType: 'application/jsonc' });

	// Connection.
	const conns = dryRun ? [] : firstArray(await api.call('GET', `/sdk/apps/${appName}/connections`));
	let connName = conns.find((c) => c.label === p.connection.label && c.type === p.connection.type)?.name;
	if (!connName) {
		const created = await api.call('POST', `/sdk/apps/${appName}/connections`, { json: { type: p.connection.type, label: p.connection.label } });
		connName = dryRun ? def.connection.name : required(created?.appConnection?.name, 'connection');
	}
	for (const [section, value] of Object.entries(p.connection.sections)) await api.section(`/sdk/apps/connections/${connName}/${section}`, value);
	console.log(`connection ${connName}`);

	// Webhook.
	const hooks = dryRun ? [] : firstArray(await api.call('GET', `/sdk/apps/${appName}/webhooks`));
	let hookName = hooks.find((h) => h.label === p.webhook.label)?.name;
	if (!hookName) {
		const created = await api.call('POST', `/sdk/apps/${appName}/webhooks`, { json: { type: p.webhook.type, label: p.webhook.label, connection: connName } });
		hookName = dryRun ? def.webhook.name : required(created?.appWebhook?.name, 'webhook');
	} else {
		await api.call('PATCH', `/sdk/apps/webhooks/${hookName}`, { json: { label: p.webhook.label, connection: connName } });
	}
	for (const [section, value] of Object.entries(p.webhook.sections)) await api.section(`/sdk/apps/webhooks/${hookName}/${section}`, value);
	console.log(`webhook ${hookName}`);

	// RPCs.
	const existingRpcs = new Set(dryRun ? [] : firstArray(await api.call('GET', `${v}/rpcs`)).map((r) => r.name));
	for (const r of p.rpcs) {
		if (existingRpcs.has(r.name)) await api.call('PATCH', `${v}/rpcs/${r.name}`, { json: { label: r.label, connection: connName } });
		else await api.call('POST', `${v}/rpcs`, { json: { name: r.name, label: r.label, connection: connName } });
		for (const [section, value] of Object.entries(r.sections)) await api.section(`${v}/rpcs/${r.name}/${section}`, value);
	}
	console.log(`rpcs ${p.rpcs.map((r) => r.name).join(', ')}`);

	// Modules.
	const existingModules = new Map(dryRun ? [] : firstArray(await api.call('GET', `${v}/modules`)).map((m) => [m.name, m]));
	for (const { meta, sections } of p.modules) {
		const have = existingModules.get(meta.name);
		if (have && Number(have.typeId) !== meta.typeId) {
			throw new Error(`Module ${meta.name} exists in Make as type ${have.typeId}, the definition says ${meta.typeId}. Make cannot change a module's type: delete it in Make, then push again.`);
		}
		if (have) {
			await api.call('PATCH', `${v}/modules/${meta.name}`, { json: { label: meta.label, description: meta.description, connection: connName } });
		} else {
			await api.call('POST', `${v}/modules`, {
				json: {
					name: meta.name,
					typeId: meta.typeId,
					label: meta.label,
					description: meta.description,
					moduleInitMode: 'blank',
					connection: connName,
					...(meta.webhook ? { webhook: hookName } : {}),
					...(meta.crud ? { crud: meta.crud } : {}),
				},
			});
		}
		for (const [section, value] of Object.entries(sections)) await api.section(`${v}/modules/${meta.name}/${section}`, value);
	}
	console.log(`modules ${p.modules.map((m) => m.meta.name).join(', ')}`);

	await api.section(`${v}/groups`, p.groups);
	await api.call('PUT', `${v}/icon`, { body: icon, contentType: 'image/png' });
	await api.call('PUT', `${v}/readme`, { body: readme, contentType: 'text/markdown' });

	console.log(`${dryRun ? 'Planned' : 'Done:'} ${api.calls} API calls.`);
	if (!dryRun) {
		console.log(`Next: open https://${zone}.make.com/sdk/apps/${appName}/${version} and follow integrations/make/SUBMITTING.md from step 3.`);
	}
}

function exportTo(dir) {
	if (!dir) throw new Error('Usage: node scripts/make-app.mjs export <dir>');
	const out = resolve(dir);
	const p = plan();
	const write = (rel, value) => {
		const file = join(out, rel);
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, typeof value === 'string' ? value : jsonc(value));
	};
	write('app.json', def.app);
	write('base.iml.json', p.base);
	write('groups.json', p.groups);
	for (const [s, value] of Object.entries(p.connection.sections)) write(`connections/${def.connection.name}/${s}.json`, value);
	for (const [s, value] of Object.entries(p.webhook.sections)) write(`webhooks/${def.webhook.name}/${s}.json`, value);
	for (const r of p.rpcs) for (const [s, value] of Object.entries(r.sections)) write(`rpcs/${r.name}/${s}.json`, value);
	for (const m of p.modules) {
		write(`modules/${m.meta.name}/meta.json`, m.meta);
		for (const [s, value] of Object.entries(m.sections)) write(`modules/${m.meta.name}/${s}.json`, value);
	}
	writeFileSync(join(out, 'icon.png'), readFileSync(ICON));
	write('readme.md', readFileSync(APP_README, 'utf8'));
	console.log(`Exported the Make app to ${out}`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
	const [cmd, arg] = process.argv.slice(2);
	const run = cmd === 'push' ? () => push({ dryRun: process.argv.includes('--dry-run') }) : cmd === 'export' ? async () => exportTo(arg) : null;
	if (!run) {
		console.error('Usage: node scripts/make-app.mjs push [--dry-run] | export <dir>');
		process.exit(2);
	}
	run().catch((err) => {
		console.error(err.message);
		process.exit(1);
	});
}
