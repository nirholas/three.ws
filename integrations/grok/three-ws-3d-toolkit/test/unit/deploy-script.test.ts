import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// deploy/oracle/3d-toolkit.sh runs on the Oracle VM as root. Its source checkout must stay
// readable by the image's non-root user, and `up <commit>` must accept a full commit hash.
// Both broke the first production deploy on 2026-12-19.

const SCRIPT = path.resolve(import.meta.dirname, '../../deploy/oracle/3d-toolkit.sh');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-script-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();

// An upstream repository with two commits, so pinning the older one is observable.
const upstream = path.join(tmp, 'upstream');
fs.mkdirSync(upstream);
git(upstream, 'init', '-q');
fs.writeFileSync(path.join(upstream, 'package.json'), '{"v":1}\n');
git(upstream, 'add', '.');
git(upstream, 'commit', '-qm', 'one');
const first = git(upstream, 'rev-parse', 'HEAD');
fs.mkdirSync(path.join(upstream, 'renderer'));
fs.writeFileSync(path.join(upstream, 'package.json'), '{"v":2}\n');
fs.writeFileSync(path.join(upstream, 'renderer', 'index.html'), '<!doctype html>\n');
git(upstream, 'add', '.');
git(upstream, 'commit', '-qm', 'two');
const second = git(upstream, 'rev-parse', 'HEAD');

// Source the script (as root would, with the script's own umask 077) and run only the checkout.
function checkout(root: string, ref: string): string {
  return execFileSync('bash', ['-c', 'set -euo pipefail; source "$1"; checkout_source "$2"; git -C "$SRC" rev-parse HEAD', 'test', SCRIPT, ref], {
    env: { ...process.env, ROOT: root, TOOLKIT_REPO: upstream },
    encoding: 'utf8',
  }).trim();
}

const mode = (p: string) => fs.statSync(p).mode & 0o777;

describe('deploy/oracle/3d-toolkit.sh checkout', () => {
  it('checks out a pinned full commit hash', () => {
    const root = path.join(tmp, 'pinned');
    expect(checkout(root, first)).toBe(first);
  });

  it('checks out a branch name', () => {
    const root = path.join(tmp, 'branch');
    expect(checkout(root, 'main')).toBe(second);
  });

  it('leaves files readable and directories traversable for the non-root image user', () => {
    const root = path.join(tmp, 'perms');
    checkout(root, 'main');
    const src = path.join(root, '3d-toolkit', 'src');
    expect(mode(path.join(src, 'package.json')) & 0o044).toBe(0o044);
    expect(mode(path.join(src, 'renderer', 'index.html')) & 0o044).toBe(0o044);
    expect(mode(path.join(src, 'renderer')) & 0o055).toBe(0o055);
  });

  it('keeps files readable when an existing checkout moves to a new commit', () => {
    const root = path.join(tmp, 'update');
    checkout(root, first);
    expect(checkout(root, second)).toBe(second);
    expect(mode(path.join(root, '3d-toolkit', 'src', 'package.json')) & 0o044).toBe(0o044);
  });

  it('repairs files left unreadable by an older version of the script', () => {
    // git only tracks the executable bit, so re-checking out the same commit keeps a 0600 file.
    const root = path.join(tmp, 'repair');
    checkout(root, 'main');
    const file = path.join(root, '3d-toolkit', 'src', 'package.json');
    fs.chmodSync(file, 0o600);
    checkout(root, 'main');
    expect(mode(file) & 0o044).toBe(0o044);
  });

  it('refuses a ref that does not exist', () => {
    expect(() => checkout(path.join(tmp, 'missing'), 'f'.repeat(40))).toThrow();
  });
});
