import { expect, it, vi } from 'vitest';

const DEAD = 'https://pub-test.r2.dev';
process.env.S3_PUBLIC_DOMAIN = DEAD;
vi.mock('../api/_lib/r2.js', async (importOriginal) => ({
	...(await importOriginal()),
	getPublicObjectBuffer: async () =>
		Buffer.from(JSON.stringify([
			{ name: 'vase', url: `${DEAD}/objects/glb/vase.glb`, thumb: `${DEAD}/objects/thumbs/vase.png` },
			{ name: 'other', url: 'https://elsewhere.example/other.glb' },
		])),
}));
const { getCatalogItem } = await import('../api/_lib/asset-catalog.js');

// The bucket's raw domain answers 403, so a catalog link on it is a dead link.
it('never hands out the raw bucket domain', async () => {
	const vase = await getCatalogItem('object:vase');
	expect(vase.url).toMatch(/\/cdn\/objects\/glb\/vase\.glb$/);
	expect(vase.thumb).toMatch(/\/cdn\/objects\/thumbs\/vase\.png$/);
	expect((await getCatalogItem('object:other')).url).toBe('https://elsewhere.example/other.glb');
});
