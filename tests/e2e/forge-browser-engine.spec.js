/**
 * "This browser" on /forge: photo to 3D on the visitor's own graphics card.
 * Playwright e2e.
 *
 * What it pins is the promise the page makes. A visitor with no account builds a
 * model from a photo, and neither the photo nor the model leaves the computer
 * until they press a button that says it will. Every request that could carry
 * either one is recorded, and the first test ends with that list empty.
 *
 * The page, the photo cutout (src/forge-photo-prep, on the processor) and every
 * result tool are the real ones. Two things are stood in for, because a test
 * machine has no graphics card: the WebGPU adapter answer, and the build worker,
 * which reports the steps the real one reports (src/forge-local/worker.js) and
 * hands back a real GLB. The Forge API is fulfilled at the route layer, like the
 * other Forge specs.
 */

import { test, expect } from '@playwright/test';

const PHOTO = 'tests/fixtures/model-critique/three-quarter.png';
const BUILT_GLB = '/accessories/hat-baseball.glb';
const COPIED_GLB = '/accessories/hat-beanie.glb';

const lane = (id, label, takesPhotos) => ({
	id,
	label,
	blurb: label,
	configured: true,
	free: true,
	byok: null,
	paths: ['image'],
	poly_control: false,
	user_images: takesPhotos,
	estimates: { image: [{ tier: 'draft', eta_seconds: 18, credits: 0 }] },
});

const CATALOG = {
	backends: [lane('nvidia', 'NVIDIA NIM', false), lane('huggingface', 'Hunyuan3D', true)],
	tiers: [{ id: 'draft', label: 'Draft', polycount: 50000 }],
	default_backend: { image: 'nvidia', geometry: 'nvidia' },
	default_backend_for_tier: { draft: { image: 'nvidia', geometry: 'nvidia' } },
};

// Speaks the message protocol of src/forge-local/worker.js.
const workerSource = (stepMs, resolution) => `
self.onmessage = async ({ data }) => {
	const post = (d, transfer) => self.postMessage({ id: data.id, ...d }, transfer || []);
	const pause = () => new Promise((r) => setTimeout(r, ${stepMs}));
	if (!(data.cutout instanceof Blob)) throw new Error('the worker was not given a cutout');
	if (data.resolution !== ${resolution}) throw new Error('the worker was given another quality');
	for (const loaded of [121e6, 485e6]) {
		post({ type: 'progress', stage: 'download', loaded, total: 485e6, network: true });
		await pause();
	}
	post({ type: 'progress', stage: 'shape' });
	await pause();
	for (const stage of ['surface', 'paint']) {
		post({ type: 'progress', stage, loaded: 0.5, total: 1 });
		await pause();
	}
	const glb = await (await fetch('${BUILT_GLB}')).arrayBuffer();
	post({ type: 'result', glb, triangles: 1000, timings: {} }, [glb]);
};`;

/** Open /forge. Returns every request that could have carried a photo or a model. */
async function open(page, { graphicsCard = true, signedIn = false, stepMs = 60, resolution = 256, query = '', noFreeEngine = false } = {}) {
	await page.addInitScript((card) => {
		try {
			localStorage.setItem(
				'threews:cookie-consent',
				JSON.stringify({ analytics: 'denied', ts: new Date().toISOString(), v: 1 }),
			);
		} catch {
			/* storage blocked: the banner then shows, as it would for that visitor */
		}
		const adapter = { info: { isFallbackAdapter: false }, limits: { maxStorageBufferBindingSize: 2 ** 31 } };
		Object.defineProperty(navigator, 'gpu', {
			configurable: true,
			value: card ? { requestAdapter: async () => adapter } : undefined,
		});
	}, graphicsCard);

	const sent = [];
	page.on('request', (req) => {
		if (req.method() === 'GET' || req.method() === 'HEAD') return;
		const { pathname } = new URL(req.url());
		const size = req.postDataBuffer()?.length || 0;
		if (/upload|storage|\/api\/forge|\/api\/avatars/.test(pathname) || size > 4096) sent.push({ pathname, size });
	});

	const path = (test) => (url) => test(url.pathname);
	await page.route(path((p) => p === '/src/forge-local/worker.js'), (route) =>
		route.fulfill({ contentType: 'text/javascript', body: workerSource(stepMs, resolution) }),
	);
	await page.route(path((p) => p === '/api/forge'), (route) => {
		const req = route.request();
		const query = new URL(req.url()).searchParams;
		if (noFreeEngine && query.get('status')) {
			return route.fulfill({ json: { state: 'unavailable', code: 'down', accepts: { text: false, photo: false } } });
		}
		if (noFreeEngine && req.method() === 'POST') {
			return route.fulfill({ status: 503, json: { error: 'generation_unavailable', message: 'down', retry_after: 30 } });
		}
		if (req.method() === 'POST') {
			return route.fulfill({
				json: { job_id: null, status: 'done', glb_url: COPIED_GLB, creation_id: 'e2e-browser-1', backend: 'huggingface', tier: 'draft', path: 'image' },
			});
		}
		if (query.get('catalog')) return route.fulfill({ json: CATALOG });
		if (query.get('health')) {
			return route.fulfill({ json: { backends: { nvidia: { status: 'up' }, huggingface: { status: 'up' } } } });
		}
		return route.fulfill({ json: {} });
	});
	await page.route(path((p) => p === '/api/auth/me'), (route) =>
		route.fulfill({ json: { user: signedIn ? { id: 'e2e-user', username: 'qa', display_name: 'QA' } : null } }),
	);
	await page.route(path((p) => p === '/api/forge-gallery'), (route) =>
		route.fulfill({ json: { enabled: false, creations: [] } }),
	);
	// Both uploads presign first, then PUT the bytes to storage.
	await page.route(path((p) => p === '/api/scene-glb-upload' || p === '/api/forge-upload'), (route) => {
		const { origin, pathname } = new URL(route.request().url());
		const model = pathname === '/api/scene-glb-upload';
		return route.fulfill({
			json: {
				upload_url: `${origin}/e2e-storage/${model ? 'model' : 'photo'}`,
				public_url: model ? `${origin}${COPIED_GLB}` : `${origin}/x-media/photo-to-3d/card.png`,
				method: 'PUT',
				headers: {},
			},
		});
	});
	await page.route(path((p) => p.startsWith('/e2e-storage/')), (route) => route.fulfill({ status: 200, body: '' }));

	await page.goto(`/forge${query}`, { waitUntil: 'domcontentloaded' });
	await page.locator('#engine button[data-browser]').waitFor({ timeout: 180_000 });
	return sent;
}

/** A Modly app on this computer. Routes and bodies as in tests/modly-local.test.js. */
async function stubModly(page) {
	let polls = 0;
	const reply = (path) => {
		if (path === '/health') return { status: 'ok' };
		if (path === '/model/all') return [{ id: 'sf3d', name: 'Stable Fast 3D', downloaded: true, loaded: true, active: true }];
		if (path === '/model/params') return [];
		if (path === '/workflow-runs/from-image') return { run_id: 'run-1', status: 'pending' };
		if (path !== '/workflow-runs/run-1') return null;
		if (!polls++) return { run_id: 'run-1', status: 'running', progress: 40, step: 'Generating mesh', output_url: null };
		return {
			run_id: 'run-1',
			status: 'done',
			progress: 100,
			output_url: '/workspace/Default/sf3d_0001.glb',
			scene_candidate: { workspace_path: 'Default/sf3d_0001.glb' },
		};
	};
	await page.route(/^http:\/\/(127\.0\.0\.1|localhost):8765\//, (route) => {
		const { pathname } = new URL(route.request().url());
		const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
		if (pathname === '/export/glb') {
			return route.fulfill({ path: `public${BUILT_GLB}`, contentType: 'model/gltf-binary', headers });
		}
		const json = reply(pathname);
		return json ? route.fulfill({ json, headers }) : route.fulfill({ status: 404, json: { detail: 'Not Found' }, headers });
	});
}

const slot = (page, state) => page.locator(`#views-grid .view-slot[data-state="${state}"]`);

async function buildFromPhoto(page) {
	await page.locator('#browser-engine-use').click();
	await page.locator('#view-file-input').setInputFiles(PHOTO);
	await expect(slot(page, 'local')).toHaveCount(1, { timeout: 90_000 });
	await page.locator('#generate').click();
	await expect(page.locator('#state-result')).toBeVisible({ timeout: 60_000 });
}

// A test machine draws the 3D viewer in software. Reduced motion stops the
// auto-rotate and the confetti, and with no video there is nothing left that
// redraws all the time, so the page answers at a normal speed.
test.use({ viewport: { width: 1366, height: 900 }, contextOptions: { reducedMotion: 'reduce' }, video: 'off' });

test.describe('Forge, "This browser" engine', () => {
	test.describe.configure({ timeout: 300_000 });

	test('builds with no account, and copies the model only after the visitor says so', async ({ page }) => {
		const sent = await open(page, { resolution: 128 });
		const panel = page.locator('#modly-panel');
		const row = page.locator('#modly-save');

		// Offered under the prompt, and a press opens the photos tab.
		await expect(panel).toBeVisible();
		await page.locator('#browser-engine-use').click();
		await expect(page.locator('#mode-switch button[data-mode="image"]')).toHaveAttribute('aria-selected', 'true');
		await expect(page.locator('#engine button[data-browser]')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('#estimate')).toContainText('your photo is not uploaded');
		// The size comes with the engine's own code, which this press loads and a
		// cold dev server first has to compile.
		await expect(page.locator('#estimate')).toContainText('485 MB', { timeout: 60_000 });
		// Every quality is free here, so nothing about holding $THREE is on screen.
		for (const id of ['#forge-seed', '#fq-holder-note', '#tier .tier-lock']) await expect(page.locator(id)).toBeHidden();
		await page.locator('#tier button[data-tier="draft"]').click();

		await buildFromPhoto(page);
		await expect(row).toContainText('Only on this computer.');
		await expect(page.locator('#viewer')).toHaveAttribute('src', /^blob:/);
		await expect(page.locator('#download')).toHaveAttribute('href', /^blob:/);
		await expect(page.locator('#forge-share-btn')).toBeHidden();

		// A tool that needs an address asks, and "Not now" leaves the model here.
		await page.locator('#forge-embed-btn').click();
		await expect(row).toContainText('Embed needs a copy of this model on three.ws.');
		await expect(page.locator('#modly-save-btn')).toBeFocused();
		await page.locator('#modly-save-skip').click();
		await expect(row).toContainText('Only on this computer.');
		await expect(page.locator('#forge-embed-btn')).toBeFocused();
		await expect(page.getByRole('dialog', { name: 'Embed this model' })).toHaveCount(0);
		expect(sent).toEqual([]);

		// After a yes, the model goes up, the photo does not, and the tool opens.
		await page.locator('#forge-embed-btn').click();
		await expect(page.locator('#modly-save-btn')).toHaveText('Copy and continue');
		await page.locator('#modly-save-btn').click();
		const embed = page.getByRole('dialog', { name: 'Embed this model' });
		await expect(embed).toContainText(encodeURIComponent(COPIED_GLB), { timeout: 30_000 });
		await expect(embed).not.toContainText('blob:');
		await expect(page.locator('#download')).toHaveAttribute('href', new RegExp(`${COPIED_GLB}$`));
		await expect(page.locator('#modly-save-btn')).toHaveText('Save to my avatars');
		await expect(page.locator('#modly-save-skip')).toBeHidden();
		expect(sent.map((r) => r.pathname)).toEqual(['/api/scene-glb-upload', '/e2e-storage/model']);
	});

	test('a copy holds the edits made to the model in this tab', async ({ page }) => {
		const sent = await open(page);
		await buildFromPhoto(page);
		const built = await page.locator('#viewer').getAttribute('src');
		const sizeOf = (url) => page.evaluate(async (u) => (await (await fetch(u)).blob()).size, url);

		await page.locator('.refine-card').first().click();
		await expect(page.locator('#viewer')).not.toHaveAttribute('src', built, { timeout: 60_000 });
		const edited = await sizeOf(await page.locator('#viewer').getAttribute('src'));
		expect(edited).not.toBe(await sizeOf(built));

		await page.locator('#modly-save-btn').click();
		await expect(page.locator('#modly-save-btn')).toHaveText('Save to my avatars', { timeout: 30_000 });
		expect(sent.find((r) => r.pathname === '/e2e-storage/model').size).toBe(edited);
	});

	test('a photo added for it is uploaded only when a hosted engine generates', async ({ page }) => {
		const sent = await open(page, { signedIn: true });
		await page.locator('#browser-engine-use').click();
		await page.locator('#view-file-input').setInputFiles(PHOTO);
		await expect(slot(page, 'local')).toHaveCount(1, { timeout: 90_000 });

		await page.locator('#engine button[data-backend="huggingface"]').click();
		await expect(slot(page, 'local')).toHaveCount(1);
		expect(sent).toEqual([]);

		// The hosted run shows its photo review first, like any other photo.
		await page.locator('#generate').click();
		await page.locator('.pp-dialog button[value="use"]').click({ timeout: 90_000 });
		await expect(page.locator('#state-result')).toBeVisible({ timeout: 60_000 });
		const paths = sent.map((r) => r.pathname);
		expect(paths.slice(0, 2)).toEqual(['/api/forge-upload', '/e2e-storage/photo']);
		expect(paths).toContain('/api/forge');
	});

	// The panel's other lane shares the run, the wait and the result code.
	test('Modly in the same panel builds, and its model is saved from the same row', async ({ page }) => {
		await stubModly(page);
		const sent = await open(page, { signedIn: true });
		await page.locator('#modly-connect').click();
		await expect(page.locator('#modly-panel')).toHaveAttribute('data-state', 'connected', { timeout: 30_000 });
		await expect(page.locator('#mode-switch button[data-mode="image"]')).toHaveAttribute('aria-selected', 'true');
		await expect(page.locator('#engine button[data-modly="1"]')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('#fq-holder-note')).toBeHidden();

		await page.locator('#view-file-input').setInputFiles(PHOTO);
		await page.locator('.pp-dialog button[value="use"]').click({ timeout: 90_000 });
		await expect(slot(page, 'uploaded')).toHaveCount(1, { timeout: 30_000 });
		await page.locator('#generate').click();
		await expect(page.locator('#state-result')).toBeVisible({ timeout: 60_000 });

		await expect(page.locator('#modly-save-btn')).toHaveText('Save to my avatars');
		await expect(page.locator('#modly-save-skip')).toBeHidden();
		await expect(page.locator('#forge-share-btn')).toBeVisible();
		// Its model gets a public copy at once, so no tool stops to ask.
		expect(sent.map((r) => r.pathname)).toContain('/e2e-storage/model');
		await page.locator('#forge-embed-btn').click();
		await expect(page.getByRole('dialog', { name: 'Embed this model' })).toBeVisible();
	});

	test('opens from a link, and Cancel leaves the photo ready for another try', async ({ page }) => {
		const sent = await open(page, { stepMs: 20_000, query: '?mode=image&engine=browser' });
		await expect(page.locator('#engine button[data-browser]')).toHaveAttribute('aria-pressed', 'true');
		await page.locator('#view-file-input').setInputFiles(PHOTO);
		await expect(slot(page, 'local')).toHaveCount(1, { timeout: 90_000 });
		await page.locator('#generate').click();
		await expect(page.locator('#gen-stages')).toContainText('Downloading the engine, 121 of 485 MB');
		await page.locator('#cancel').click();
		await expect(page.locator('#state-empty')).toBeVisible();
		await expect(page.locator('#generate')).toBeEnabled();
		await expect(slot(page, 'local')).toHaveCount(1);
		expect(sent).toEqual([]);
	});

	test('leads the way on when no free engine can take the job, and one press builds the same photo', async ({ page }) => {
		const sent = await open(page, { signedIn: true, noFreeEngine: true, query: '?mode=image&engine=huggingface' });
		await page.locator('#view-file-input').setInputFiles(PHOTO);
		await page.locator('.pp-dialog button[value="use"]').click({ timeout: 90_000 });
		await expect(slot(page, 'uploaded')).toHaveCount(1, { timeout: 30_000 });
		await page.locator('#generate').click();

		const offer = page.locator('#local-offer a');
		await expect(offer).toHaveText('Generate on your computer instead (free, uses your GPU)');
		await expect(offer).toBeFocused();
		await expect(offer).toHaveClass(/btn--primary/);
		await expect(page.locator('#retry')).toHaveClass(/btn--ghost/);
		await expect(page.locator('#local-offer')).toContainText('485 MB', { timeout: 60_000 });

		const before = sent.length;
		await offer.click();
		await expect(page.locator('#state-result')).toBeVisible({ timeout: 60_000 });
		await expect(page.locator('#modly-save')).toContainText('Only on this computer.');
		expect(sent).toHaveLength(before);
	});

	test('is the button in the status line when free generation is down, and asks for a photo', async ({ page }) => {
		await open(page, { noFreeEngine: true });
		await page.locator('[data-forge-free-status] a[data-local-generate]').click();
		await expect(page).toHaveURL(/\/forge$/);
		await expect(page.locator('#mode-switch button[data-mode="image"]')).toHaveAttribute('aria-selected', 'true');
		await expect(page.locator('#engine button[data-browser]')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('#views-grid .view-slot').first()).toBeFocused();
	});

	test('sends a computer that cannot run it here to the page that says what it needs', async ({ page }) => {
		await open(page, { graphicsCard: false, noFreeEngine: true });
		await expect(page.locator('#engine button[data-browser]')).toBeDisabled({ timeout: 30_000 });
		await page.locator('[data-forge-free-status] a[data-local-generate]').click();
		await expect(page).toHaveURL(/\/forge-local$/);
	});

	test('a computer that cannot run it says why, and keeps the hosted engines', async ({ page }) => {
		await open(page, { graphicsCard: false });
		const use = page.locator('#browser-engine-use');
		await expect(use).toHaveAttribute('aria-disabled', 'true', { timeout: 30_000 });
		await expect(page.locator('#engine button[data-browser]')).toBeDisabled();
		await expect(page.locator('#browser-engine-note')).toBeHidden();
		// Focus and Enter: Playwright's click waits for aria-disabled to clear.
		await use.focus();
		await page.keyboard.press('Enter');
		await expect(page.locator('#browser-engine-note')).toContainText('cannot reach your graphics card');
		await expect(page.locator('#mode-switch button[data-mode="text"]')).toHaveAttribute('aria-selected', 'true');
		await expect(page.locator('#engine button[data-backend="nvidia"]')).toHaveAttribute('aria-pressed', 'true');
	});
});
