// The Splat Viewer named every download after the URL's last segment and typed
// it application/octet-stream. A scene fetched from `/file/abc123?dl=1` saved
// as `abc123?dl=1`, and a .ply was handed out with no type an app could use.
import { describe, expect, it } from 'vitest';
import { splatDownloadName, splatExtension, splatMimeType, sniffSplatFileType } from '../src/splat-files.js';

const bytes = (...b) => new Uint8Array([...b, 0, 0, 0, 0]).buffer;

describe('splat download names', () => {
	it('maps every Spark file type to its extension', () => {
		expect(splatExtension('ply')).toBe('ply');
		expect(splatExtension('spz')).toBe('spz');
		expect(splatExtension('ksplat')).toBe('ksplat');
		expect(splatExtension('pcsogszip')).toBe('sog');
		expect(splatExtension('pcsogs')).toBe('json');
		expect(splatExtension(undefined)).toBe('splat');
	});

	it('types a download by what it holds', () => {
		expect(splatMimeType('ply')).toBe('application/x-ply');
		expect(splatMimeType('pcsogszip')).toBe('application/zip');
		expect(splatMimeType('pcsogs')).toBe('application/json');
		expect(splatMimeType('splat')).toBe('application/octet-stream');
		expect(splatMimeType('spz')).toBe('application/octet-stream');
	});

	it('drops the query and hash and adds the missing extension', () => {
		expect(splatDownloadName('https://cdn.example/file/abc123?dl=1#x', 'ply')).toBe('abc123.ply');
	});

	it('keeps a matching extension and replaces a wrong splat one', () => {
		expect(splatDownloadName('garden.SPZ', 'spz')).toBe('garden.SPZ');
		expect(splatDownloadName('garden.splat', 'ply')).toBe('garden.ply');
		expect(splatDownloadName('v1.2-garden', 'splat')).toBe('v1.2-garden.splat');
	});

	it('strips path tricks and falls back to a plain name', () => {
		expect(splatDownloadName('../../etc/passwd', 'splat')).toBe('passwd.splat');
		expect(splatDownloadName('<script>.ply', 'ply')).toBe('script-.ply');
		expect(splatDownloadName('', 'ksplat')).toBe('splat.ksplat');
		expect(splatDownloadName('%E0%A4%A', 'splat')).toBe('E0-A4-A.splat');
	});
});

describe('splat format sniff', () => {
	it('trusts magic bytes over the name', () => {
		expect(sniffSplatFileType('scene.splat', bytes(0x70, 0x6c, 0x79, 0x0a))).toBe('ply');
		expect(sniffSplatFileType('scene.splat', bytes(0x50, 0x4b, 0x03, 0x04))).toBe('pcsogszip');
		expect(sniffSplatFileType('scene.splat', bytes(0x1f, 0x8b))).toBe('spz');
	});

	it('falls back to the name, then the headerless layout', () => {
		expect(sniffSplatFileType('a.ksplat?x=1', bytes(1, 2))).toBe('ksplat');
		expect(sniffSplatFileType('a.sog', bytes(1, 2))).toBe('pcsogszip');
		expect(sniffSplatFileType('download', bytes(1, 2))).toBe('splat');
	});
});
