// api/_lib/http.js error() answers { error: '<code>', error_description: '<sentence>' }.
// These agent panels threw `j.error.message` from that body, which is always undefined
// (error is a string), so a refused equip, fork, delete, mirror action, patronage save,
// agent save, withdrawal, review or chat call toasted a generic fallback instead of the
// server's sentence. The reads sit in closures inside page modules that have no
// exports to drive, so this pins the source: each read must lead with error_description
// and keep the nested read as the second option.
//
// Endpoints (all api/_lib/http.js error()): /api/strategies*, /api/agents/:id/strategies,
// /api/agents/:id/mirror/*, /api/agents/:id/solana/patronage, PUT /api/agents/:id,
// /api/agents/:id/wallet/withdraw, /api/brain/chat, /api/marketplace/agents/:id/reviews,
// /api/agents/:id and /api/agents/:id/alpha/candidates.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const count = (src, needle) => src.split(needle).length - 1;

const READS = [
	['src/strategies.js', "j?.error_description || j?.error?.message || 'Fork failed'", 1],
	['src/strategies.js', "j?.error_description || j?.error?.message || 'Could not update'", 1],
	['src/strategies.js', "j?.error_description || j?.error?.message || 'Delete failed'", 1],
	['src/shared/strategy-forms.js', "j?.error_description || j?.error?.message || 'Could not equip'", 1],
	['src/shared/agent-strategy-panel.js', "j?.error_description || j?.error?.message || 'Could not equip'", 1],
	['src/shared/agent-mirror-panel.js', "j?.error_description || j?.error?.message || 'Action failed'", 1],
	['src/shared/agent-patronage.js', 'j.error_description || j.error?.message || j.message || `HTTP ${res.status}`', 1],
	['src/shared/agent-patronage.js', 'j.error_description || j.error?.message || `HTTP ${res.status}`', 2],
	['src/dashboard-next/studio-adapter.js', 'detail?.error_description || detail?.error?.message || `PUT ${resp.status}`', 1],
	['src/studio/agent-studio-store.js', 'detail?.error_description || detail?.error?.message || `PUT ${resp.status}`', 1],
	['src/studio/money/money-studio.js', "payload?.error_description || payload?.error?.message || 'Withdrawal failed.'", 1],
	['src/studio/brain/brain-runtime.js', 'detail?.error_description || detail?.error?.message || detail?.message || `chat ${resp.status}`', 1],
	['src/agent-detail.js', "json.error_description || json.error?.message || 'Save failed'", 1],
	['src/alpha-copilot.js', 'j?.error_description || j?.error?.message || `Could not load agent', 1],
	['src/alpha-copilot.js', "j?.error_description || j?.error?.message || 'feed unavailable'", 1],
];

describe('agent panels read the flat error envelope', () => {
	for (const [file, snippet, times] of READS) {
		it(`${file}: ${snippet.slice(0, 70)}`, () => {
			expect(count(read(file), snippet)).toBe(times);
		});
	}
});
