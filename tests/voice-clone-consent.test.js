// Cloning a voice copies a real person's likeness. The Content Policy forbids
// cloning a voice without the speaker's permission, so every clone endpoint must
// refuse a request that does not carry the uploader's attestation, and record
// the attestation it accepts. This suite pins the helper and guards that every
// route which calls createClonedVoice goes through it.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const audit = { rows: [] };
vi.mock('../api/_lib/audit.js', () => ({
	logAudit: (entry) => { audit.rows.push(entry); },
	logAuditNow: async (entry) => { audit.rows.push(entry); return true; },
}));

const { readVoiceConsent, requireVoiceConsent, VOICE_CONSENT_HEADER } = await import('../api/_lib/voice-consent.js');

function makeRes() {
	return {
		statusCode: 200, headers: {}, body: '', headersSent: false, writableEnded: false,
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(chunk) { if (chunk !== undefined) this.body += chunk; this.writableEnded = true; },
	};
}

beforeEach(() => { audit.rows = []; });

describe('readVoiceConsent', () => {
	it('accepts only the two attestations the UI offers', () => {
		expect(readVoiceConsent({ headers: { [VOICE_CONSENT_HEADER]: 'own' } })).toBe('own');
		expect(readVoiceConsent({ headers: { [VOICE_CONSENT_HEADER]: 'permission' } })).toBe('permission');
		expect(readVoiceConsent({ headers: { [VOICE_CONSENT_HEADER]: ' Own ' } })).toBe('own');
		expect(readVoiceConsent({ headers: { [VOICE_CONSENT_HEADER]: 'yes' } })).toBe(null);
		expect(readVoiceConsent({ headers: {} })).toBe(null);
		expect(readVoiceConsent({})).toBe(null);
	});
});

describe('requireVoiceConsent', () => {
	it('refuses a clone with no attestation, with a 400 that says what to send', () => {
		const res = makeRes();
		expect(requireVoiceConsent({ headers: {}, url: '/api/x' }, res, { userId: 'u1', resourceId: 'a1' })).toBe(false);
		expect(res.statusCode).toBe(400);
		const body = JSON.parse(res.body);
		expect(body.error).toBe('voice_consent_required');
		expect(body.error_description).toMatch(new RegExp(VOICE_CONSENT_HEADER));
		expect(audit.rows).toHaveLength(0);
	});

	it('lets an attested clone through and records who attested what', () => {
		const res = makeRes();
		const req = { headers: { [VOICE_CONSENT_HEADER]: 'permission', 'user-agent': 'ua' }, url: '/api/x' };
		expect(requireVoiceConsent(req, res, { userId: 'u1', resourceId: 'a1', surface: 'agent-voice' })).toBe('permission');
		expect(res.writableEnded).toBe(false);
		expect(audit.rows).toHaveLength(1);
		expect(audit.rows[0]).toMatchObject({ userId: 'u1', action: 'voice-clone-consent', resourceId: 'a1', meta: { consent: 'permission', surface: 'agent-voice' } });
	});
});

describe('every voice-clone route requires the attestation', () => {
	const ROOT = resolve(import.meta.dirname, '..');
	const files = [];
	(function walk(dir) {
		for (const name of readdirSync(dir)) {
			const p = join(dir, name);
			if (statSync(p).isDirectory()) { if (name !== '_lib' && name !== 'node_modules') walk(p); }
			else if (name.endsWith('.js')) files.push(p);
		}
	})(join(ROOT, 'api'));

	const cloners = files.filter((f) => /\bcreateClonedVoice\s*\(/.test(readFileSync(f, 'utf8')));

	it('finds the clone routes', () => {
		expect(cloners.map((f) => relative(ROOT, f)).sort()).toEqual(expect.arrayContaining(['api/agents/_id/voice.js', 'api/tts/eleven-clone.js']));
	});

	for (const f of cloners) {
		it(`${relative(ROOT, f)} checks consent before cloning`, () => {
			const src = readFileSync(f, 'utf8');
			const gate = src.search(/\brequireVoiceConsent\s*\(/);
			expect(gate, 'requireVoiceConsent call').toBeGreaterThan(-1);
			expect(gate, 'consent is checked before the upstream clone').toBeLessThan(src.search(/\bcreateClonedVoice\s*\(/));
		});
	}
});
