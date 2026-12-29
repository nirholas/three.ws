// The splat-avatar container. The proxy GLB and the PLY are built here byte by
// byte, so every assertion can name the value it expects.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'fflate';
import { Matrix4 } from 'three';
import {
	SPLAT_AVATAR_EXTENSION, SPLAT_MIME_PLY, SPLAT_MIME_SPZ, attachSplatAvatar, hasSplatAvatarExtension, isSplatAvatarGlb, parseSplatAvatarGlb, writeSplatAvatarGlb,
} from '../src/index.js';
import { detectSplatMimeType, payloadSplatCount, readGlb, writeGlb } from '../src/format.js';

function makePly(count) {
	const head = new TextEncoder().encode(`ply\nformat binary_little_endian 1.0\nelement vertex ${count}\nproperty float x\nproperty float y\nproperty float z\nend_header\n`);
	const out = new Uint8Array(head.length + count * 12);
	out.set(head);
	return out;
}

function makeProxyGlb() {
	const ibm = new Float32Array(48);
	for (let j = 0; j < 3; j++) ibm.set(new Matrix4().makeTranslation(0, -[0, 1, 1.6][j], 0).toArray(), j * 16);
	return writeGlb({
		asset: { version: '2.0' },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes: [
			{ name: 'mixamorig:Hips', translation: [0, 1, 0], children: [1] },
			{ name: 'mixamorig:Spine', translation: [0, 0.3, 0], children: [2] },
			{ name: 'mixamorig:Head', translation: [0, 0.3, 0] },
		],
		skins: [{ joints: [0, 1, 2], inverseBindMatrices: 0 }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'MAT4' }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: ibm.byteLength }],
		buffers: [{ byteLength: ibm.byteLength }],
	}, new Uint8Array(ibm.buffer));
}

const joints = Uint8Array.of(0, 0, 0, 0, 1, 2, 0, 0, 2, 0, 0, 0);
const weights = Uint8Array.of(255, 0, 0, 0, 200, 55, 0, 0, 255, 0, 0, 0);
const write = (extra = {}) => writeSplatAvatarGlb({ glb: makeProxyGlb(), splatBytes: makePly(3), joints, weights, ...extra });

test('what is written parses back the same', () => {
	const rest = new Float32Array(48).map((_, i) => i);
	const glb = write({ splatMatrix: new Matrix4().makeTranslation(0, 0.25, 0).toArray(), restMatrices: rest, source: { name: 'made up', licence: 'CC0-1.0' } });
	assert.ok(isSplatAvatarGlb(glb));
	const p = parseSplatAvatarGlb(glb);
	assert.equal(p.ext.version, 1);
	assert.equal(p.splatMimeType, SPLAT_MIME_PLY);
	assert.equal(p.count, 3);
	assert.deepEqual(p.splatBytes, makePly(3));
	assert.deepEqual(p.joints, joints);
	assert.deepEqual(p.weights, weights);
	assert.deepEqual(p.restMatrices, rest);
	assert.equal(p.splatMatrix[13], 0.25);
	assert.deepEqual(p.ext.source, { name: 'made up', licence: 'CC0-1.0' });
	assert.deepEqual(p.ext.binding, { style: 'bone4', source: 'triangle-barycentric' });
});

test('optional parts have their defaults', () => {
	const p = parseSplatAvatarGlb(write());
	assert.equal(p.restMatrices, null);
	assert.deepEqual(p.splatMatrix, new Matrix4().toArray());
	assert.equal(p.ext.source, undefined);
});

test('the extension is used, never required, and bones get canonical names', () => {
	const { json } = readGlb(write());
	assert.ok(hasSplatAvatarExtension(json));
	assert.ok(json.extensionsUsed.includes(SPLAT_AVATAR_EXTENSION));
	assert.ok(!json.extensionsRequired?.includes(SPLAT_AVATAR_EXTENSION));
	assert.deepEqual(json.nodes.map((n) => n.name), ['Hips', 'Spine', 'Head']);
});

test('the writer refuses bindings that do not fit', () => {
	assert.throws(() => write({ weights: Uint8Array.of(255, 0, 0, 0, 200, 50, 0, 0, 255, 0, 0, 0) }), /do not sum to 255/);
	assert.throws(() => write({ joints: Uint8Array.of(0, 0, 0, 0, 1, 3, 0, 0, 2, 0, 0, 0) }), /references joint 3 of 3/);
	assert.throws(() => write({ joints: new Uint8Array(8), weights: new Uint8Array(8) }), /Uint8Array of 12/);
	assert.throws(() => write({ splatMatrix: [1, 2] }), /16 finite numbers/);
});

test('the reader refuses files that lie about themselves', () => {
	const edited = (edit) => {
		const { json, bin } = readGlb(write());
		edit(json, json.extensions[SPLAT_AVATAR_EXTENSION]);
		return writeGlb(json, bin);
	};
	const v2 = edited((j, ext) => { ext.version = 2; });
	assert.equal(isSplatAvatarGlb(v2), false);
	assert.throws(() => parseSplatAvatarGlb(v2), /version 2 is not supported/);
	assert.throws(() => parseSplatAvatarGlb(edited((j, ext) => { ext.splats.count = 4; })), /payload holds 3 splats/);
	assert.throws(() => parseSplatAvatarGlb(edited((j, ext) => { j.bufferViews[ext.splats.bufferView].byteLength = 1e9; })), /runs past/);
	assert.throws(() => parseSplatAvatarGlb(edited((j, ext) => { j.bufferViews[ext.splats.bufferView].byteOffset = -40; })), /runs past/);
	assert.throws(() => parseSplatAvatarGlb(edited((j, ext) => { j.accessors[ext.joints].byteOffset = -4; })), /runs past/);
	assert.throws(() => parseSplatAvatarGlb(edited((j, ext) => { j.accessors[ext.joints].count = 2; })), /expected 3/);
	assert.throws(() => parseSplatAvatarGlb(edited((j) => { delete j.extensions; })), /no THREEWS_splat_avatar/);
	assert.throws(() => parseSplatAvatarGlb(new Uint8Array(30)), /not a GLB/);
	assert.equal(isSplatAvatarGlb(new Uint8Array(3)), false);
});

test('payloads are recognised and counted from their headers', () => {
	assert.equal(detectSplatMimeType(makePly(3)), SPLAT_MIME_PLY);
	assert.equal(detectSplatMimeType(Uint8Array.of(1, 2, 3, 4)), null);
	const header = new DataView(new ArrayBuffer(64));
	header.setUint32(0, 0x5053474e, true);
	header.setUint32(8, 1234, true);
	const spz = gzipSync(new Uint8Array(header.buffer));
	assert.equal(detectSplatMimeType(spz), SPLAT_MIME_SPZ);
	assert.equal(payloadSplatCount(spz, SPLAT_MIME_SPZ), 1234);
	assert.throws(() => payloadSplatCount(gzipSync(new Uint8Array(4)), SPLAT_MIME_SPZ), /shorter than its header/);
});

test('attachSplatAvatar says what is wrong before it loads a renderer', async () => {
	await assert.rejects(attachSplatAvatar({}, {}), /WebGL2 renderer/);
	const renderer = { isWebGLRenderer: true, capabilities: { isWebGL2: true } };
	await assert.rejects(attachSplatAvatar({ scene: {}, parser: { json: {} } }, { renderer }), /no THREEWS_splat_avatar/);
});
