import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Workspace, isWithin } from '../../src/security/paths.js';
import { osTmp, tmpWorkspace } from '../helpers.js';

describe('workspace sandbox', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => cleanups.splice(0).forEach((f) => f()));

  function setup() {
    const t = tmpWorkspace();
    cleanups.push(t.cleanup);
    fs.mkdirSync(path.join(t.dir, 'models'));
    fs.writeFileSync(path.join(t.dir, 'models', 'a.glb'), 'x');
    return { dir: t.dir, ws: t.ctx.workspace! };
  }

  it('isWithin handles prefixes correctly', () => {
    expect(isWithin('/a/b', '/a/b')).toBe(true);
    expect(isWithin('/a/b', '/a/b/c')).toBe(true);
    expect(isWithin('/a/b', '/a/bc')).toBe(false);
    expect(isWithin('/a/b', '/a')).toBe(false);
  });

  it('reads files inside the root, relative or absolute', async () => {
    const { dir, ws } = setup();
    expect((await ws.readFile('models/a.glb', 10)).bytes.length).toBe(1);
    expect((await ws.readFile(path.join(dir, 'models/a.glb'), 10)).bytes.length).toBe(1);
  });

  it('rejects ../ traversal and absolute paths outside the root', async () => {
    const { ws } = setup();
    await expect(ws.readFile('../../../etc/hostname', 1e6)).rejects.toThrow(/outside the workspace/);
    await expect(ws.readFile('/etc/hostname', 1e6)).rejects.toThrow(/outside the workspace/);
    await expect(ws.readFile('models/../../x', 1e6)).rejects.toThrow(/outside the workspace/);
  });

  it('rejects URLs, file: URIs and NUL bytes as paths', async () => {
    const { ws } = setup();
    await expect(ws.readFile('file:///etc/hostname', 1e6)).rejects.toThrow(/URL/);
    await expect(ws.readFile('https://example.com/a.glb', 1e6)).rejects.toThrow(/URL/);
    await expect(ws.readFile('models/a\0.glb', 1e6)).rejects.toThrow(/NUL/);
  });

  it('does not follow symlinks that leave the root', async () => {
    const { dir, ws } = setup();
    const outside = osTmp();
    cleanups.push(() => fs.rmSync(outside, { recursive: true, force: true }));
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'link.glb'));
    fs.symlinkSync(outside, path.join(dir, 'linkdir'));
    await expect(ws.readFile('link.glb', 1e6)).rejects.toThrow(/symlink/);
    await expect(ws.readFile('linkdir/secret.txt', 1e6)).rejects.toThrow(/symlink/);
  });

  it('follows symlinks that stay inside the root', async () => {
    const { dir, ws } = setup();
    fs.symlinkSync(path.join(dir, 'models', 'a.glb'), path.join(dir, 'inside.glb'));
    expect((await ws.readFile('inside.glb', 10)).bytes.length).toBe(1);
  });

  it('enforces the size cap', async () => {
    const { ws } = setup();
    await expect(ws.readFile('models/a.glb', 0)).rejects.toThrow(/limit/);
  });

  it('output: refuses overwrite unless asked, refuses symlink targets and escaping dirs', async () => {
    const { dir, ws } = setup();
    await expect(ws.resolveOutput('models/a.glb')).rejects.toThrow(/already exists/);
    expect(await ws.resolveOutput('models/a.glb', { overwrite: true })).toBe(path.join(fs.realpathSync(dir), 'models', 'a.glb'));
    const outside = osTmp();
    cleanups.push(() => fs.rmSync(outside, { recursive: true, force: true }));
    fs.symlinkSync(path.join(outside, 'x.glb'), path.join(dir, 'dangling.glb'));
    await expect(ws.resolveOutput('dangling.glb', { overwrite: true })).rejects.toThrow(/symlink/);
    fs.symlinkSync(outside, path.join(dir, 'outdir'));
    await expect(ws.resolveOutput('outdir/new.glb')).rejects.toThrow(/outside/);
    await expect(ws.resolveOutput('outdir/sub/new.glb')).rejects.toThrow(/outside/);
    expect(fs.existsSync(path.join(outside, 'sub'))).toBe(false);
    const target = await ws.resolveOutput('new/dir/out.glb');
    await ws.writeFile(target, new Uint8Array([1, 2, 3]));
    expect(fs.readFileSync(target).length).toBe(3);
  });

  it('constructor resolves the real root', () => {
    const { dir } = setup();
    expect(new Workspace(dir + '/models/..').root).toBe(fs.realpathSync(dir));
  });
});
