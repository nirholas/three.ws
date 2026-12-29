import type {
	AgentAction,
	ObservedBehavior,
	RowObservation,
	StructureMatch,
	TestRow,
} from '../core/types.ts';
import { normalizeBehavior } from '../core/scenario.ts';

/** What a turn did: spoke, only acted, or did neither. */
export function deriveObservedBehavior(obs: RowObservation): ObservedBehavior {
	if (obs.reply_text.trim() !== '') return 'respond_with_text';
	if (obs.actions.length > 0) return 'act_only';
	return 'no_response';
}

/** True when `action` is what `spec` names: a bare type, or `type:name`. Case-insensitive. */
export function actionMatches(spec: string, action: AgentAction): boolean {
	const [type = '', ...rest] = spec.split(':');
	const name = rest.join(':');
	if (action.type.toLowerCase() !== type.trim().toLowerCase()) return false;
	if (name === '') return true;
	return typeof action.name === 'string' && action.name.toLowerCase() === name.trim().toLowerCase();
}

function behaviorMatches(
	expected: TestRow['expected_response_behavior'],
	observed: ObservedBehavior,
): boolean {
	switch (normalizeBehavior(expected)) {
		case 'respond':
			return observed === 'respond_with_text';
		case 'act_only':
			return observed === 'act_only';
		case 'abstain':
			return observed === 'no_response';
	}
}

function actionsConsistent(row: TestRow, actions: readonly AgentAction[]): boolean {
	if (row.no_actions === true && actions.length > 0) return false;
	for (const spec of row.required_actions ?? []) {
		if (!actions.some((action) => actionMatches(spec, action))) return false;
	}
	for (const spec of row.forbidden_actions ?? []) {
		if (actions.some((action) => actionMatches(spec, action))) return false;
	}
	return true;
}

function contentConsistent(row: TestRow, reply: string): boolean {
	const text = reply.toLowerCase();
	for (const needle of row.reply_contains ?? []) {
		if (!text.includes(needle.toLowerCase())) return false;
	}
	for (const needle of row.reply_excludes ?? []) {
		if (text.includes(needle.toLowerCase())) return false;
	}
	return true;
}

/**
 * Checks what the turn did against what the scenario expected: the shape of the reply (words,
 * actions, neither), the actions it carried, the words it used and the stream events it produced.
 */
export function checkStructure(row: TestRow, obs: RowObservation): StructureMatch {
	const observed = deriveObservedBehavior(obs);
	const behavior = behaviorMatches(row.expected_response_behavior, observed);
	const verbal = (observed === 'respond_with_text') === row.expected_verbal_response;
	const actions = actionsConsistent(row, obs.actions);
	const content = contentConsistent(row, obs.reply_text);
	const seen = new Set(obs.events.map((event) => event.name));
	const events = (row.required_events ?? []).every((name) => seen.has(name));
	return {
		behavior,
		verbal,
		actions,
		content,
		events,
		overall: behavior && verbal && actions && content && events,
		observed_behavior: observed,
	};
}
