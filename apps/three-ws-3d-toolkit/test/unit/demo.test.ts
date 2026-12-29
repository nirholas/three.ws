import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { FIXTURES, REPO, tmpWorkspace } from '../helpers.js';

// The demo scripts are given folders on the command line. Nothing here reaches the network: the runs
// stop before their first model call.

const t = tmpWorkspace('demo-');
afterAll(() => t.cleanup());

const BOX = path.join(FIXTURES, 'khronos', 'Box.glb');
const script = (name: string) => path.join(REPO, 'demo', name);
function folder(name: string, files: Record<string, string> = {}): string {
  const dir = path.join(t.dir, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
  return dir;
}
function gitProject(name: string): string {
  const dir = folder(name, { 'index.html': 'page' });
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: dir, stdio: 'ignore' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'page');
  return dir;
}
const run = (name: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [script(name), ...args], { cwd: t.dir, encoding: 'utf8', timeout: 20_000, env: { ...process.env, ...env } });

describe('demo/agent-project.mjs', () => {
  it('leaves a folder that is not the demo project alone unless --reset is given', () => {
    const dir = folder('notes', { 'notes.txt': 'mine' });
    const r = run('agent-project.mjs', ['--dir', dir, '--model', BOX, '--port', '0']);
    expect(fs.readdirSync(dir)).toEqual(['notes.txt']);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/--reset/);
  });

  it('keeps the old project when the model for the new one is missing', () => {
    const dir = folder('old-project', { 'index.html': 'edited page' });
    const r = run('agent-project.mjs', ['--dir', dir, '--model', path.join(t.dir, 'nope.glb'), '--port', '0', '--reset']);
    expect(fs.readFileSync(path.join(dir, 'index.html'), 'utf8')).toBe('edited page');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/nope\.glb/);
  });

  it.each([
    ['a new folder', []],
    ['an old project with --reset', ['--reset']],
  ])('creates and serves the project in %s', async (name, flags) => {
    const dir = path.join(t.dir, name.replace(/ /g, '-'));
    if (flags.length) folder(path.basename(dir), { 'index.html': 'edited page', 'old.txt': 'x' });
    const child = spawn(process.execPath, [script('agent-project.mjs'), '--dir', dir, '--model', BOX, '--port', '0', ...flags]);
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout.on('data', (d) => String(d).includes('serving') && resolve());
        child.on('exit', (code) => reject(new Error(`exit ${code}`)));
      });
    } finally {
      child.kill();
    }
    expect(fs.readFileSync(path.join(dir, 'index.html'), 'utf8')).toContain('GLTFLoader');
    expect(fs.existsSync(path.join(dir, 'public', 'models', 'camera.glb'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'old.txt'))).toBe(false);
  });
});

describe('demo recorders: --out', () => {
  // What an earlier run leaves, next to files that are not the recorder's.
  const before = { 'transcript.json': '{}', 'img-1.png': 'old', 'img-12.jpeg': 'old', 'turn-1.jsonl': 'old', 'notes.txt': 'mine', 'img-final.png': 'mine' };
  const fakeGrok = path.join(t.dir, 'grok.sh');
  fs.writeFileSync(fakeGrok, '#!/bin/sh\n[ "$1" = --version ] && echo "grok 0"\nexit 0\n', { mode: 0o755 });
  // Ends the run at its first request.
  const noNetwork = path.join(t.dir, 'no-network.mjs');
  fs.writeFileSync(noNetwork, 'globalThis.fetch = () => process.exit(7);\n');

  const recorders: Array<[string, string[], Record<string, string>]> = [
    ['record-agent.mjs', ['--grok', fakeGrok], { GROK_HOME: path.join(t.dir, 'grok-home') }],
    ['api-agent-run.mjs', ['--port', 'none'], { XAI_API_KEY: 'test', NODE_OPTIONS: `--import=${noNetwork}` }],
  ];
  it.skipIf(process.platform === 'win32').each(recorders)('%s removes only what an earlier run wrote', (name, args, env) => {
    const out = folder(`out-${name}`, before);
    fs.mkdirSync(path.join(out, 'api'));
    run(name, ['--project', gitProject(`project-${name}`), '--out', out, ...args], env);
    const left = fs.readdirSync(out);
    expect(left).toEqual(expect.arrayContaining(['api', 'img-final.png', 'notes.txt']));
    expect(left).not.toContain('transcript.json');
    expect(left).not.toContain('img-1.png');
    expect(left).not.toContain('img-12.jpeg');
  });

  it.skipIf(process.platform === 'win32').each(recorders)('%s changes nothing when the project is not there', (name, args, env) => {
    const out = folder(`kept-${name}`, before);
    const r = run(name, ['--project', path.join(t.dir, 'no-such-project'), '--out', out, ...args], env);
    expect(r.status).not.toBe(0);
    expect(fs.readdirSync(out).sort()).toEqual(Object.keys(before).sort());
  });
});
