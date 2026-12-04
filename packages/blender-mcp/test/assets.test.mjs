// Offline coverage for the asset-library helpers behind search_assets and
// import_asset: ranking a Poly Haven listing, choosing a resolution, deciding
// which texture maps to download, and the catalog thumbnail URL. The inputs
// follow the shapes Poly Haven's /assets and /files endpoints return.
//
// Run: node --test packages/blender-mcp/test/assets.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { catalogThumbnail, pickResolution, rankPolyhaven, textureDownloadPlan } from '../src/lib/assets.js';

const LISTING = {
	WoodenChair_01: { name: 'Wooden Chair 01', type: 2, tags: ['wood', 'chair', 'furniture'], categories: ['seating'], download_count: 900 },
	painted_wooden_chair_01: { name: 'Painted Wooden Chair 01', type: 2, tags: ['chair', 'wood'], categories: ['seating'], download_count: 400 },
	ArmChair_01: { name: 'Arm Chair 01', type: 2, tags: ['chair', 'leather'], categories: ['seating'], download_count: 2000 },
	wooden_table_02: { name: 'Wooden Table 02', type: 2, tags: ['wood', 'table'], categories: ['furniture'], download_count: 5000 },
	red_brick: { name: 'Red Brick', type: 1, tags: ['brick', 'wall'], categories: ['wall'], download_count: 7000 },
};

test('every query word has to match, and the name match ranks first', () => {
	const ranked = rankPolyhaven(LISTING, 'wooden chair', 10);
	assert.equal(ranked.relaxed, false);
	assert.deepEqual(
		ranked.results.map((r) => r.id),
		['WoodenChair_01', 'painted_wooden_chair_01'],
		'the table matches "wooden" only and the armchair "chair" only, so neither is an exact match',
	);
	assert.equal(ranked.results[0].asset_type, 'models');
	assert.equal(ranked.results[0].license, 'CC0');
	assert.equal(ranked.results[0].page, 'https://polyhaven.com/a/WoodenChair_01');
});

test('ties go to the more downloaded asset', () => {
	const ranked = rankPolyhaven(LISTING, 'chair', 10);
	assert.deepEqual(ranked.results.map((r) => r.id).slice(0, 1), ['ArmChair_01']);
});

test('with no full match the closest partial matches come back flagged relaxed', () => {
	const ranked = rankPolyhaven(LISTING, 'leather sofa', 10);
	assert.equal(ranked.relaxed, true);
	assert.deepEqual(ranked.results.map((r) => r.id), ['ArmChair_01']);
});

test('an empty query lists the most downloaded first, within the limit', () => {
	const ranked = rankPolyhaven(LISTING, '', 2);
	assert.equal(ranked.matched, 5);
	assert.deepEqual(ranked.results.map((r) => r.id), ['red_brick', 'wooden_table_02']);
	assert.equal(ranked.results[0].asset_type, 'textures');
});

test('pickResolution takes the one asked for, else the nearest available', () => {
	assert.equal(pickResolution({ '1k': {}, '2k': {}, '4k': {} }, '2k'), '2k');
	assert.equal(pickResolution({ '2k': {}, '4k': {}, '8k': {} }, '1k'), '2k');
	assert.equal(pickResolution({ '1k': {}, '2k': {} }, '8k'), '2k');
	assert.equal(pickResolution({}, '1k'), null);
});

const file = (name) => ({ url: `https://dl.polyhaven.org/file/ph-assets/Textures/${name}`, size: 1000, md5: 'x' });

test('a texture plan takes one map per channel, JPEG first, PNG for displacement', () => {
	const plan = textureDownloadPlan(
		{
			Diffuse: { '1k': { jpg: file('red_brick_diff_1k.jpg'), png: file('red_brick_diff_1k.png') } },
			nor_gl: { '1k': { jpg: file('red_brick_nor_gl_1k.jpg'), exr: file('red_brick_nor_gl_1k.exr') } },
			nor_dx: { '1k': { jpg: file('red_brick_nor_dx_1k.jpg') } },
			Displacement: { '1k': { jpg: file('red_brick_disp_1k.jpg'), png: file('red_brick_disp_1k.png') } },
			Rough: { '1k': { jpg: file('red_brick_rough_1k.jpg') } },
		},
		'1k',
	);
	assert.deepEqual(Object.keys(plan).sort(), ['base_color', 'displacement', 'normal', 'roughness']);
	assert.equal(plan.base_color.format, 'jpg');
	assert.equal(plan.displacement.format, 'png');
	assert.match(plan.normal.url, /nor_gl/, 'Blender wants the OpenGL normal map, not DirectX');
});

test('a packed ARM map replaces separate roughness and metalness', () => {
	const plan = textureDownloadPlan(
		{
			Diffuse: { '2k': { jpg: file('metal_diff_2k.jpg') } },
			arm: { '2k': { jpg: file('metal_arm_2k.jpg') } },
			Rough: { '2k': { jpg: file('metal_rough_2k.jpg') } },
			Metal: { '2k': { jpg: file('metal_metal_2k.jpg') } },
		},
		'1k',
	);
	assert.deepEqual(Object.keys(plan).sort(), ['arm', 'base_color']);
	assert.equal(plan.arm.resolution, '2k', 'the nearest available resolution stands in for a missing one');
});

test('catalog thumbnails go through the three.ws resizing proxy', () => {
	const thumb = 'https://pub-2534e921bf9c4314addcd4d8a6e98b7b.r2.dev/objects/polyhaven/thumbs/ArmChair_01.png';
	const url = new URL(catalogThumbnail(thumb));
	assert.equal(url.pathname, '/api/img');
	assert.equal(url.searchParams.get('url'), thumb);
	assert.equal(url.searchParams.get('w'), '256');
	assert.equal(catalogThumbnail(null), null);
});
