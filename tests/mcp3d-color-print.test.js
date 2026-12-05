// prepare_color_print (api/_mcp3d/tools/print.js): the MCP path from a colored
// model to a painted multi-filament 3MF plus slicer deep links. Real GLBs built
// in memory go through the real loader, splitter and 3MF writer; only the
// network fetch and object storage are swapped, because the production fetcher
// refuses loopback hosts.

import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { loadMesh } from '../api/_lib/print/mesh-io.js';
import { createColorPrintTool, toolDefs } from '../api/_mcp3d/tools/print.js';
import { TOOL_PRICING } from '../api/_mcp3d/pricing.js';
import { ROBOT_COLORS, robotGlb } from './helpers/color-print-glb.js';

const ID = '3c0152ec-0acb-47e5-a0fd-532320b754fd';
const ORIGIN = 'https://three.ws';
const channelGap = (a, b) => {
	const x = parseInt(a.replace('#', ''), 16);
	const y = parseInt(b.replace('#', ''), 16);
	return Math.max(...[16, 8, 0].map((sh) => Math.abs(((x >> sh) & 255) - ((y >> sh) & 255))));
};
const open = async () => ({ success: true, reset: Date.now() });

async function robotSource() {
	const mesh = await loadMesh(await robotGlb(), { color: true, surface: true });
	return { mesh, title: 'Blocky robot' };
}

function tool(overrides = {}) {
	const stored = new Map();
	const calls = { creation: [], url: [] };
	const t = createColorPrintTool({
		loadCreation: async (id) => {
			calls.creation.push(id);
			return id === ID ? robotSource() : null;
		},
		loadUrl: async (url) => {
			calls.url.push(url);
			return robotSource();
		},
		store: async (key, body) => {
			stored.set(key, body);
			return `${ORIGIN}/cdn/${key}`;
		},
		limiter: open,
		origin: () => ORIGIN,
		...overrides,
	});
	return { t, stored, calls };
}

describe('prepare_color_print', () => {
	it('is registered with explicit annotations and a price', () => {
		const def = toolDefs.find((d) => d.name === 'prepare_color_print');
		expect(def).toBeTruthy();
		expect(def.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true });
		expect(TOOL_PRICING.prepare_color_print.amount_usdc).toBeGreaterThan(0);
	});

	it('answers a creation with its stable slicer URL, deep links and slot shares', async () => {
		const { t, stored } = tool();
		const out = await t.handler({ creation_id: ID.toUpperCase(), filaments: 4, size_mm: 80 }, { userId: 'u1' });
		expect(out.isError).toBeUndefined();
		const s = out.structuredContent;
		expect(s.file_url).toBe(`${ORIGIN}/api/slicer/${ID}/80mm/4color/model.3mf`);
		expect(s.slicer_links.orcaslicer).toBe(`orcaslicer://open?file=${encodeURIComponent(s.file_url)}`);
		expect(s.slicer_links.bambu_studio).toBe(`bambustudio://open?file=${encodeURIComponent(s.file_url)}`);
		expect(s.model_page).toBe(`${ORIGIN}/m/${ID}`);
		// The robot has three colors, so a 4-filament request uses three slots.
		// Auto colors come from a quantized histogram, so each lands within a few
		// levels of the model's own color rather than on it exactly.
		const expected = [ROBOT_COLORS.navy, ROBOT_COLORS.red, ROBOT_COLORS.white];
		expect(s.filaments).toHaveLength(3);
		s.filaments.forEach((f, i) => expect(channelGap(f.hex, expected[i])).toBeLessThanOrEqual(6));
		expect(s.filaments.map((f) => Math.round(f.share * 100))).toEqual([78, 20, 2]);
		expect(Math.max(...s.size_mm)).toBeCloseTo(80, 0);
		expect(out.content[0].text).toMatch(/fewer distinct colors than requested/);
		expect(stored.size).toBe(0);
	});

	it('snaps to the caller spools in slot order', async () => {
		const { t } = tool();
		const out = await t.handler({ creation_id: ID, palette: ['#F5F5F5', '1b2a6b', '#c0392b'] }, {});
		const s = out.structuredContent;
		expect(s.mode).toBe('palette');
		expect(s.file_url).toBe(`${ORIGIN}/api/slicer/${ID}/f5f5f5-1b2a6b-c0392b/model.3mf`);
		expect(s.filaments.map((f) => f.hex)).toEqual(['#F5F5F5', '#1B2A6B', '#C0392B']);
		expect(s.filaments.map((f) => Math.round(f.share * 100))).toEqual([2, 78, 20]);
	});

	it('converts a foreign GLB URL into a stored, painted 3MF at a content-addressed key', async () => {
		const { t, stored, calls } = tool();
		const out = await t.handler({ glb_url: 'https://models.example.org/robot.glb', filaments: 3 }, {});
		expect(out.isError).toBeUndefined();
		expect(calls.creation).toEqual([]);
		const [key, body] = [...stored.entries()][0];
		expect(key).toMatch(/^print\/filament\/[0-9a-f]{32}\/model\.3mf$/);
		expect(out.structuredContent.file_url).toBe(`${ORIGIN}/cdn/${key}`);
		expect(out.structuredContent.creation_id).toBeUndefined();

		const xml = strFromU8(unzipSync(new Uint8Array(body))['3D/3dmodel.model']);
		expect(xml).toContain('<basematerials');
		const codes = new Set([...xml.matchAll(/paint_color="([0-9A-F]+)"/g)].map((m) => m[1]));
		expect([...codes].sort()).toEqual(['0C', '4', '8']);

		// Same model, same settings: same key.
		const again = await t.handler({ glb_url: 'https://models.example.org/robot.glb', filaments: 3 }, {});
		expect(again.structuredContent.file_url).toBe(out.structuredContent.file_url);
	});

	it('treats a GLB on this site that names a creation as that creation', async () => {
		const { t, stored, calls } = tool();
		const out = await t.handler({ glb_url: `${ORIGIN}/cdn/forge/${ID}.glb` }, {});
		expect(calls.creation).toEqual([ID]);
		expect(calls.url).toEqual([]);
		expect(out.structuredContent.file_url).toBe(`${ORIGIN}/api/slicer/${ID}/4color/model.3mf`);
		expect(stored.size).toBe(0);
	});

	it('does not trust a creation id in a foreign URL', async () => {
		const { t, calls } = tool();
		await t.handler({ glb_url: `https://elsewhere.example.org/${ID}.glb` }, {});
		expect(calls.creation).toEqual([]);
		expect(calls.url).toHaveLength(1);
	});

	it('rejects bad input with a typed error and no conversion', async () => {
		const { t, calls } = tool();
		const cases = [
			[{}, 'validation_error'],
			[{ creation_id: ID, glb_url: 'https://a.example/x.glb' }, 'validation_error'],
			[{ creation_id: 'nope' }, 'validation_error'],
			[{ creation_id: ID, filaments: 9 }, 'invalid_filaments'],
			[{ creation_id: ID, palette: ['#000000'] }, 'invalid_filaments'],
			[{ creation_id: ID, filaments: 3, palette: ['#000000', '#ffffff'] }, 'validation_error'],
			[{ creation_id: ID, size_mm: 900 }, 'validation_error'],
		];
		for (const [args, code] of cases) {
			const out = await t.handler(args, {});
			expect(out.isError, JSON.stringify(args)).toBe(true);
			expect(out.structuredContent.code, JSON.stringify(args)).toBe(code);
		}
		expect(calls.creation).toEqual([]);
	});

	it('reports a missing creation, a colorless model and the rate limit', async () => {
		const missing = await tool().t.handler({ creation_id: '00000000-0000-4000-8000-000000000000' }, {});
		expect(missing.structuredContent.code).toBe('creation_not_found');

		const { mesh } = await robotSource();
		const gray = tool({ loadUrl: async () => ({ mesh: { ...mesh, colors: null }, title: '' }) });
		const colorless = await gray.t.handler({ glb_url: 'https://a.example/gray.glb' }, {});
		expect(colorless.structuredContent.code).toBe('no_color');

		const limited = tool({ limiter: async () => ({ success: false, reset: Date.now() + 30_000 }) });
		const out = await limited.t.handler({ creation_id: ID }, {});
		expect(out.structuredContent.code).toBe('rate_limited');
		expect(out.structuredContent.retry_after).toBeGreaterThan(0);
		expect(limited.calls.creation).toEqual([]);
	});
});
