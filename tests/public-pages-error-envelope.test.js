// api/_lib/http.js error() answers { error: '<code>', error_description: '<sentence>' }.
// These pages read `.error.message` from that body, which is always undefined (error is a
// string), so the person saw "Could not load your agents: 409" or a generic fallback
// instead of the server's sentence. The reads sit in closures or inline page scripts with
// no exports to drive, so this pins the source: each read leads with error_description
// and keeps the nested read as the second option.
//
// Endpoints (all api/_lib/http.js error()): /api/agents (api/agents.js),
// /api/crypto/airdrops (api/crypto/airdrops.js), /api/wars (api/wars.js),
// /api/vroid/models (api/vroid/models.js).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const read = (f) => readFileSync(join(root, f), 'utf8');
const count = (src, needle) => src.split(needle).length - 1;

const READS = [
	['src/earnings-page.js', 'json?.error_description || json?.error?.message || agents.status', 1],
	['src/airdrops.js', "body?.error_description || body?.error?.message || body?.message || 'Check the address", 1],
	['src/airdrops.js', "body?.error_description || body?.error?.message || body?.message || 'The activity sources", 1],
	['src/game/war-portal.js', 'payload?.error_description || payload?.error?.message || payload?.message || `http ${r.status}`', 1],
	['pages/import-vroid.html', "data?.error_description || data?.error?.message || `Couldn't load your VRoid Hub library", 1],
];

describe('public pages read the flat error envelope', () => {
	for (const [file, snippet, times] of READS) {
		it(`${file}: ${snippet.slice(0, 70)}`, () => {
			expect(count(read(file), snippet)).toBe(times);
		});
	}
});
