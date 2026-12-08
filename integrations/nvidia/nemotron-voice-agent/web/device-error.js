// SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
// SPDX-License-Identifier: Apache-2.0
//
// Turn a Pipecat DeviceError into the message the visitor sees.
//
// @pipecat-ai/client-js does not fail connect() when the microphone is
// refused: it emits RTVIEvent.DeviceError and joins the call anyway, so the
// visitor would hear the agent and never be heard. face.js ends the call on a
// microphone error and shows what micErrorMessage() returns.

const BLOCKED = {
	title: 'Microphone blocked',
	text: 'Allow microphone access for this page in the browser address bar, then connect again.',
};

/**
 * @param {{ devices?: string[], type?: string, message?: string, details?: { sourceError?: Error } } | null} err
 * @returns {{ title: string, text: string } | null} null when the error does not concern the microphone
 */
export function micErrorMessage(err) {
	if (!err || !Array.isArray(err.devices) || !err.devices.includes('mic')) return null;
	const source = err.details?.sourceError;
	if (err.type === 'permissions' || err.type === 'blocked' || source?.name === 'NotAllowedError') return BLOCKED;
	if (err.type === 'not-found' || source?.name === 'NotFoundError') {
		return { title: 'No microphone found', text: 'Plug in or enable a microphone, then connect again.' };
	}
	if (err.type === 'in-use' || source?.name === 'NotReadableError') {
		return {
			title: 'Microphone in use',
			text: 'Another application is holding the microphone. Close it, then connect again.',
		};
	}
	if (err.type === 'undefined-mediadevices') {
		return {
			title: 'Microphone unavailable',
			text: 'This browser exposes no microphone on this page. Open it over https or from localhost.',
		};
	}
	const detail = source?.message || err.message || 'The browser gave no reason.';
	return { title: 'Microphone unavailable', text: `${detail} Check the microphone, then connect again.` };
}
