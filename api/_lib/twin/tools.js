// Twin operations shared by the REST routes (api/twin/*) and the MCP tools
// (api/_mcp/tools/twin.js), so the page, an agent and a script see the same
// answers and the same guard. Everything returns plain data.
//
// Tag ids, names and values originate in the plant (or a shell file a customer
// uploaded), so they are untrusted text. They travel in structured fields and
// are never concatenated into an instruction.

import { alarmLevel, evaluateBinding, numericValue, QUALITY } from '../../../src/twin/bindings.js';
import { TWIN_ERR, TwinError } from './adapter.js';
import { flushHistory, withTwin } from './runtime.js';
import { readHistory } from './store.js';
import { proposeWrite } from './writes.js';

const EXPLAIN_WINDOW_MS = 30 * 60_000;

function nameOf(twin, tag) {
	return twin.asset_model?.tags?.[tag] || null;
}

/** Browse what can be bound. Names from an imported shell are attached where known. */
export async function listTags(twin, { path = '', limit = 200 } = {}) {
	const result = await withTwin(twin, (bridge) => bridge.browse(path, { limit }));
	const tags = (result.tags || []).map((t) => ({ ...t, aas: nameOf(twin, t.id) }));
	return { tags, more: Boolean(result.more) };
}

/** The current value and quality of the bound tags (or the ones asked for), with each binding's alarm. */
export async function readValues(twin, { tags } = {}) {
	const wanted = tags?.length ? tags : [...new Set((twin.bindings || []).map((b) => b.tag))];
	return withTwin(twin, async (bridge) => {
		await bridge.watch(wanted);
		const out = [];
		for (const tag of wanted) {
			let sample = bridge.sampleOf(tag);
			if (!sample || sample.quality !== QUALITY.GOOD) sample = await bridge.read(tag).catch(() => sample);
			const bindings = (twin.bindings || []).filter((b) => b.tag === tag);
			out.push({
				tag,
				name: nameOf(twin, tag)?.name || null,
				value: sample?.value ?? null,
				quality: sample?.quality ?? 'no_data',
				at: sample?.at ?? null,
				alarm: sample ? bindings.map((b) => evaluateBinding(b, sample).alarm).sort().pop() || 'none' : 'none',
			});
		}
		return { status: bridge.status(), values: out };
	});
}

export async function history(twin, userId, tag, opts = {}) {
	await flushHistory(twin.id);
	const points = await readHistory(twin.id, userId, tag, opts);
	return points || [];
}

/**
 * Why is this binding in alarm? Built from the live sample, the binding's
 * thresholds and the last 30 minutes of recorded history, so the answer names
 * the threshold crossed, how far over, when it crossed and what the tag did
 * before. It reports facts; it does not guess a cause the data cannot show.
 */
export async function explainAlarm(twin, userId, { bindingId, tag } = {}) {
	const binding = (twin.bindings || []).find((b) => (bindingId ? b.id === bindingId : b.tag === tag));
	if (!binding) throw new TwinError(TWIN_ERR.UNKNOWN_TAG, 'No binding matches that id or tag.');
	if (!binding.alarm) return { binding: binding.id, tag: binding.tag, alarm: 'none', explanation: 'This binding has no alarm thresholds, so it cannot be in alarm.' };

	const { status, values } = await readValues(twin, { tags: [binding.tag] });
	const live = values[0];
	const now = Date.now();
	const points = await history(twin, userId, binding.tag, { from: new Date(now - EXPLAIN_WINDOW_MS), to: new Date(now), maxPoints: 60 });
	const a = binding.alarm;
	const value = live.value === null ? null : numericValue(live.value);

	let level = 'none';
	let crossed = null;
	if (live.quality === QUALITY.GOOD && value !== null) {
		level = alarmLevel(a, value);
		const order = [['highRed', 'above', (v, t) => v >= t], ['lowRed', 'below', (v, t) => v <= t], ['highAmber', 'above', (v, t) => v >= t], ['lowAmber', 'below', (v, t) => v <= t]];
		for (const [key, dir, test] of order) {
			if (a[key] !== undefined && test(value, a[key])) {
				crossed = { threshold: key, limit: a[key], direction: dir, margin: Math.abs(value - a[key]) };
				break;
			}
		}
	}

	const first = crossed ? points.find((p) => (crossed.direction === 'above' ? p.max >= crossed.limit : p.min <= crossed.limit)) : null;
	const spanMin = points.length ? Math.min(...points.map((p) => p.min)) : null;
	const spanMax = points.length ? Math.max(...points.map((p) => p.max)) : null;
	const group = nameOf(twin, binding.tag)?.group || null;
	const neighbours = group
		? (twin.bindings || []).filter((b) => b.id !== binding.id && nameOf(twin, b.tag)?.group === group).map((b) => ({ binding: b.id, tag: b.tag, name: nameOf(twin, b.tag)?.name || null }))
		: [];

	let explanation;
	if (live.quality !== QUALITY.GOOD) explanation = `The tag is ${live.quality}, so no alarm is computed. A silent source is not an alarm and is not shown as one.`;
	else if (level === 'none') explanation = `The value ${value} is inside every threshold, so there is no alarm now.`;
	else explanation = `The value ${value} is ${crossed.direction} the ${crossed.threshold} limit of ${crossed.limit} by ${Number(crossed.margin.toFixed(4))}${first ? `, and it first crossed that limit about ${Math.max(1, Math.round((now - first.t) / 60_000))} minutes ago` : ''}. Over the last 30 minutes the tag ranged from ${spanMin ?? 'n/a'} to ${spanMax ?? 'n/a'}.`;

	return {
		binding: binding.id,
		tag: binding.tag,
		name: nameOf(twin, binding.tag)?.name || null,
		alarm: level,
		value: live.value,
		quality: live.quality,
		crossed,
		firstCrossedAt: first ? first.t : null,
		window: { minutes: 30, min: spanMin, max: spanMax, points: points.length },
		thresholds: a,
		sameGroup: neighbours,
		link: status.connected ? 'live' : 'last known',
		explanation,
	};
}

/** Park a setpoint change for human approval. Never writes. */
export async function proposeSetpoint(twin, userId, { tag, value, reason, agentId = null }) {
	const { values } = await readValues(twin, { tags: [tag] }).catch(() => ({ values: [] }));
	const request = await proposeWrite({ twin, userId, tag, value, current: values[0]?.value ?? null, reason, agentId });
	return {
		approval_required: true,
		approval_id: request.id,
		status: request.status,
		expires_at: request.expires_at,
		summary: request.summary,
		inbox: '/approvals',
	};
}
