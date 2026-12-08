// Microphone failures on the three.ws face for NVIDIA's Nemotron Voice Agent
// blueprint (integrations/nvidia/nemotron-voice-agent/web/device-error.js).
// Pipecat's client does not fail connect() when the microphone is refused: it
// emits a DeviceError and joins the call anyway, so the visitor hears the
// agent but is never heard. The page turns that event into an actionable
// error with micErrorMessage(); these are the shapes the client emits.
import { describe, expect, it } from 'vitest';

import { micErrorMessage } from '../integrations/nvidia/nemotron-voice-agent/web/device-error.js';

// Same fields as @pipecat-ai/client-js DeviceError(devices, type, message, details).
function deviceError(devices, type, message, details) {
	return Object.assign(new Error(message ?? `Device error for ${devices.join(', ')}: ${type}`), {
		devices,
		type,
		details,
	});
}

describe('micErrorMessage', () => {
	it('reports a refused microphone permission as blocked, with the fix', () => {
		const m = micErrorMessage(deviceError(['mic'], 'permissions', 'Permission denied', { blockedBy: 'user' }));
		expect(m.title).toBe('Microphone blocked');
		expect(m.text).toMatch(/allow microphone access/i);
	});

	it('reads a NotAllowedError carried as the source error of an unknown-type failure', () => {
		const source = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
		const m = micErrorMessage(deviceError(['mic'], 'unknown', source.message, { sourceError: source }));
		expect(m.title).toBe('Microphone blocked');
	});

	it('names a missing microphone, one in use, and a page without media devices', () => {
		expect(micErrorMessage(deviceError(['mic'], 'not-found')).title).toBe('No microphone found');
		expect(micErrorMessage(deviceError(['mic'], 'in-use')).title).toBe('Microphone in use');
		const insecure = micErrorMessage(deviceError(['mic', 'cam'], 'undefined-mediadevices'));
		expect(insecure.title).toBe('Microphone unavailable');
		expect(insecure.text).toMatch(/https|localhost/i);
	});

	it('keeps the browser message for anything it does not recognise', () => {
		const m = micErrorMessage(deviceError(['mic'], 'constraints', 'Requested device not found'));
		expect(m.title).toBe('Microphone unavailable');
		expect(m.text).toContain('Requested device not found');
	});

	it('ignores camera-only errors, since the page never asks for a camera', () => {
		expect(micErrorMessage(deviceError(['cam'], 'permissions'))).toBeNull();
		expect(micErrorMessage(null)).toBeNull();
	});
});
