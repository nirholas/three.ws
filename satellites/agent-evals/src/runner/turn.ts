import { ThreeWsError, type ChatTurn, type ThreeWsClient } from '../client/threeWs.ts';
import type {
	RowObservation,
	RowTimestamps,
	RunConfig,
	TestRow,
	TurnError,
} from '../core/types.ts';
import { voiceTurnAudio } from './tts.ts';

export type TurnConfig = Pick<
	RunConfig,
	'agentId' | 'turnTimeoutMs' | 'speakReplies' | 'ttsProvider' | 'ttsVoice' | 'ttsDir'
>;

function toTurnError(err: unknown, stage: TurnError['stage']): TurnError {
	if (err instanceof ThreeWsError) {
		return {
			kind: err.kind,
			stage: err.stage === 'agents' ? stage : err.stage,
			message: err.message,
			...(err.status === undefined ? {} : { status: err.status }),
		};
	}
	const message = err instanceof Error ? err.message : String(err);
	return { kind: 'network', stage, message };
}

/**
 * Plays one turn against the agent: a text turn goes straight to chat, a voice turn is spoken to
 * WAV, transcribed, and the transcript is what the agent is asked. Never throws: a failure is
 * returned on the observation so the row can be classified.
 */
export async function playTurn(
	row: TestRow,
	history: readonly ChatTurn[],
	client: ThreeWsClient,
	config: TurnConfig,
	signal?: AbortSignal,
): Promise<RowObservation> {
	const timestamps: RowTimestamps = {};
	const obs: RowObservation = {
		test_id: row.test_id,
		session_id: row.session_id,
		sequence_index: row.sequence_index,
		input_kind: row.input_kind,
		timestamps,
		events: [],
		reply_text: '',
		actions: [],
		guarded: false,
		retries: 0,
		retry_wait_ms: 0,
	};
	// Waiting out a capacity refusal is not the agent being slow, so it does not eat the deadline.
	const calls = row.input_kind === 'Voice In' ? 3 : 1;
	const deadline = AbortSignal.timeout(config.turnTimeoutMs + calls * client.retryBudgetMs);
	const turnSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
	let stage: TurnError['stage'] = row.input_kind === 'Voice In' ? 'tts' : 'chat';
	try {
		let message = row.input_text;
		if (row.input_kind === 'Voice In') {
			const wav = await voiceTurnAudio(row, client, config, turnSignal);
			stage = 'asr';
			const heard = await client.transcribe(wav, turnSignal);
			timestamps.t_asr_start = heard.tRequest;
			timestamps.t_asr_end = heard.tEnd;
			obs.retries += heard.retries;
			obs.retry_wait_ms += heard.retryWaitMs;
			if (heard.confidence !== undefined) obs.asr_confidence = heard.confidence;
			obs.user_transcript = heard.text;
			if (heard.text === '') {
				obs.error = {
					kind: 'empty',
					stage: 'asr',
					message: 'speech recognition heard nothing in the audio',
				};
				return obs;
			}
			message = heard.text;
		}
		stage = 'chat';
		const reply = await client.chat({
			message,
			history,
			agentId: config.agentId,
			signal: turnSignal,
		});
		timestamps.t_chat_start = reply.tRequest;
		timestamps.t_first_chunk = reply.tFirstChunk;
		timestamps.t_done = reply.tDone;
		obs.events = reply.events;
		obs.reply_text = reply.text;
		obs.actions = reply.actions;
		obs.guarded = reply.guarded;
		obs.retries += reply.retries;
		obs.retry_wait_ms += reply.retryWaitMs;
		if (reply.model) obs.model = reply.model;
		if (reply.provider) obs.provider = reply.provider;
		if (config.speakReplies && reply.text.trim() !== '') {
			stage = 'speak';
			const start = performance.now();
			await client.speak(reply.text, config.ttsVoice, turnSignal);
			timestamps.t_speak_start = start;
			timestamps.t_speak_end = performance.now();
		}
	} catch (err) {
		if (err instanceof ThreeWsError) {
			obs.retries += err.retries;
			obs.retry_wait_ms += err.retryWaitMs;
		}
		obs.error = toTurnError(err, stage);
	}
	return obs;
}
