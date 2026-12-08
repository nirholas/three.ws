// MCP tools for live industrial twins (api/_lib/twin/).
//
// Reads are free and account-scoped, like the home tools: a twin is reachable
// only through a connection its owner made under their own account. The one
// write-shaped tool, twin_propose_setpoint, never writes. It parks the change in
// the approvals inbox and returns approval_required; a person answers there and
// the platform performs the write. There is no `confirmed` argument anywhere in
// these schemas for a model to set.
//
// Tag ids, names and values come from a plant or an uploaded shell file, so they
// travel in structuredContent and the text carries only counts and ids.

import { TwinError } from '../../_lib/twin/adapter.js';
import { getTwin, listTwins, publicTwin } from '../../_lib/twin/store.js';
import { explainAlarm, history, listTags, proposeSetpoint, readValues } from '../../_lib/twin/tools.js';

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const TWIN_ID = { type: 'string', description: 'The twin id from twin_list.' };

function ok(text, structured) {
	return { content: [{ type: 'text', text }], structuredContent: structured };
}

function fail(err) {
	if (err instanceof TwinError) {
		return { content: [{ type: 'text', text: err.message }], structuredContent: { error: err.code, message: err.message }, isError: true };
	}
	throw err;
}

async function withTwinFor(args, auth, fn) {
	if (!auth?.userId) return fail(new TwinError('twin_not_found', 'Sign in to use twins.'));
	const twin = await getTwin(args?.twin_id, auth.userId);
	if (!twin) return fail(new TwinError('twin_not_found', 'No such twin on this account.'));
	try {
		return await fn(twin, auth.userId);
	} catch (err) {
		return fail(err);
	}
}

export const toolDefs = [
	{
		name: 'twin_list',
		title: 'List industrial twins',
		annotations: READ,
		description: 'List the live twins on this account: id, label, source kind (mqtt, opcua, homeassistant), status and how many bindings each has. Use this first to find the twin_id every other twin tool needs.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		scope: 'home:read',
		async handler(_args, auth) {
			if (!auth?.userId) return fail(new TwinError('twin_not_found', 'Sign in to use twins.'));
			const twins = (await listTwins(auth.userId)).map(publicTwin).map((t) => ({ id: t.id, label: t.label, kind: t.kind, status: t.status, bindings: t.bindings.length }));
			return ok(`${twins.length} twin(s).`, { twins });
		},
	},
	{
		name: 'twin_list_tags',
		title: 'List a twin\'s tags',
		annotations: READ,
		description: 'Browse what a twin\'s source offers: MQTT topics and JSON paths seen recently, OPC UA nodes under a path, or Home Assistant entities. Names imported from an Asset Administration Shell are attached. Use this to discover which tags a twin can bind before reading them.',
		inputSchema: { type: 'object', properties: { twin_id: TWIN_ID, path: { type: 'string', description: 'Folder to browse (OPC UA NodeId, MQTT topic prefix). Empty is the root.' }, limit: { type: 'integer', minimum: 1, maximum: 500 } }, required: ['twin_id'], additionalProperties: false },
		scope: 'home:read',
		handler: (args, auth) => withTwinFor(args, auth, async (twin) => {
			const r = await listTags(twin, { path: args.path || '', limit: args.limit || 200 });
			return ok(`${r.tags.length} tag(s)${r.more ? ', more available' : ''}.`, r);
		}),
	},
	{
		name: 'twin_read_values',
		title: 'Read current tag values',
		annotations: READ,
		description: 'Read the current value, quality (good, stale, disconnected, bad) and alarm level of a twin\'s bound tags, or of the tags listed. A stale or disconnected tag carries its last known value but is never reported as in alarm. Use this to check what a twin is doing right now.',
		inputSchema: { type: 'object', properties: { twin_id: TWIN_ID, tags: { type: 'array', items: { type: 'string' }, maxItems: 100 } }, required: ['twin_id'], additionalProperties: false },
		scope: 'home:read',
		handler: (args, auth) => withTwinFor(args, auth, async (twin) => {
			const r = await readValues(twin, { tags: args.tags });
			const alarms = r.values.filter((v) => v.alarm !== 'none').length;
			return ok(`${r.values.length} tag(s), ${alarms} in alarm, link ${r.status.state}.`, r);
		}),
	},
	{
		name: 'twin_tag_history',
		title: 'Read a tag\'s history',
		annotations: READ,
		description: 'Downsampled history for one tag (average, min, max per interval). Defaults to the last hour; from and to are ISO times. Use this to see how a tag has trended or to find when it changed.',
		inputSchema: { type: 'object', properties: { twin_id: TWIN_ID, tag: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, points: { type: 'integer', minimum: 10, maximum: 2000 } }, required: ['twin_id', 'tag'], additionalProperties: false },
		scope: 'home:read',
		handler: (args, auth) => withTwinFor(args, auth, async (twin, userId) => {
			const from = args.from ? new Date(args.from) : undefined;
			const to = args.to ? new Date(args.to) : undefined;
			if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) throw new TwinError('twin_bad_value', 'from and to must be ISO times.');
			const points = await history(twin, userId, args.tag, { from, to, maxPoints: args.points || 300 });
			return ok(`${points.length} point(s).`, { tag: args.tag, points });
		}),
	},
	{
		name: 'twin_explain_alarm',
		title: 'Explain an alarm',
		annotations: READ,
		description: 'Explain why a binding is (or is not) in alarm: the live value, which threshold it crossed and by how much, when it first crossed in the last 30 minutes, the tag\'s range over that window and other bound tags in the same asset group. Reports measured facts only. Use this when a binding is in alarm, or is expected to be, and the person asks why.',
		inputSchema: { type: 'object', properties: { twin_id: TWIN_ID, binding_id: { type: 'string' }, tag: { type: 'string' } }, required: ['twin_id'], additionalProperties: false },
		scope: 'home:read',
		handler: (args, auth) => withTwinFor(args, auth, async (twin, userId) => {
			const r = await explainAlarm(twin, userId, { bindingId: args.binding_id, tag: args.tag });
			return ok(`Alarm level ${r.alarm} on binding ${r.binding}.`, r);
		}),
	},
	{
		name: 'twin_propose_setpoint',
		title: 'Propose a setpoint change',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
		description: 'Propose writing a value to a tag. This NEVER writes: it places a request in the owner\'s approvals inbox and returns approval_required. Tell the person to approve it there; the platform performs the write after they do. A rejected or expired request changes nothing. Use this when the person wants a tag set to a new value.',
		inputSchema: { type: 'object', properties: { twin_id: TWIN_ID, tag: { type: 'string' }, value: { type: ['number', 'boolean', 'string'] }, reason: { type: 'string', maxLength: 300 } }, required: ['twin_id', 'tag', 'value'], additionalProperties: false },
		scope: 'home:act',
		handler: (args, auth) => withTwinFor(args, auth, async (twin, userId) => {
			const r = await proposeSetpoint(twin, userId, { tag: args.tag, value: args.value, reason: args.reason });
			return { content: [{ type: 'text', text: `Approval required. Request ${r.approval_id} is waiting in the approvals inbox. Nothing was written.` }], structuredContent: r, isError: false };
		}),
	},
];
