import { execFileSync, spawnSync } from 'node:child_process';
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

// deploy() with docker, build, start and probe replaced by recording stubs: no Docker or root needed.
function deploy(opts: { prev?: string; healthy: string[]; tags: string[] }): { status: number; log: string[]; deployed: string } {
  const root = fs.mkdtempSync(path.join(tmp, 'deploy-'));
  const dir = path.join(root, '3d-toolkit');
  fs.mkdirSync(dir, { recursive: true });
  if (opts.prev) fs.writeFileSync(path.join(dir, 'deployed-commit'), `${opts.prev}\n`);
  const logFile = path.join(root, 'calls.log');
  const stubs = `
    rec() { printf '%s\\n' "$*" >> "$CALLS"; }
    docker() {
      rec "docker $*"
      case "$1 $2" in
        "image inspect") [[ " $TAGS " == *" \${3##*:} "* ]] ;;
        "images "*) printf '%s\\n' $TAGS ;;
        *) return 0 ;;
      esac
    }
    build() { rec "build $1"; printf '%s\\n' "$NEW" > "$DIR/deployed-commit"; }
    start() { rec "start $(cat "$DIR/deployed-commit")"; }
    boot_unit() { :; }
    probe() { rec "probe"; [[ " $HEALTHY " == *" $(cat "$DIR/deployed-commit") "* ]]; }`;
  const res = spawnSync('bash', ['-c', `source "$1"; ${stubs}\n deploy main`, 'test', SCRIPT], {
    env: { ...process.env, ROOT: root, CALLS: logFile, NEW: NEW_SHA, TAGS: opts.tags.join(' '), HEALTHY: opts.healthy.join(' ') },
    encoding: 'utf8',
  });
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n') : [];
  return { status: res.status ?? -1, log, deployed: fs.readFileSync(path.join(dir, 'deployed-commit'), 'utf8').trim() };
}

const NEW_SHA = 'a'.repeat(40);
const PREV_SHA = 'b'.repeat(40);
const OLD_SHA = 'c'.repeat(40);
const short = (s: string) => s.slice(0, 12);

describe('deploy/oracle/3d-toolkit.sh deploy', () => {
  it('rolls back to the previous image when the new one fails its checks', () => {
    const r = deploy({ prev: PREV_SHA, healthy: [PREV_SHA], tags: ['current', short(NEW_SHA), short(PREV_SHA)] });
    expect(r.status).not.toBe(0);
    expect(r.log).toContain(`docker tag three-ws-3d-toolkit:${short(PREV_SHA)} three-ws-3d-toolkit:current`);
    expect(r.log.filter((l) => l.startsWith('start')).at(-1)).toBe(`start ${PREV_SHA}`);
    expect(r.deployed).toBe(PREV_SHA);
    expect(r.log.some((l) => l.startsWith('docker rmi'))).toBe(false);
  });

  it('fails without a rollback target on the first deploy', () => {
    const r = deploy({ healthy: [], tags: ['current', short(NEW_SHA)] });
    expect(r.status).not.toBe(0);
    expect(r.log.some((l) => l.startsWith('docker tag'))).toBe(false);
  });

  it('keeps the new and previous images and removes older ones after a healthy deploy', () => {
    const r = deploy({ prev: PREV_SHA, healthy: [NEW_SHA], tags: ['current', short(NEW_SHA), short(PREV_SHA), short(OLD_SHA)] });
    expect(r.status).toBe(0);
    const removed = r.log.filter((l) => l.startsWith('docker rmi'));
    expect(removed).toEqual([`docker rmi three-ws-3d-toolkit:${short(OLD_SHA)}`]);
    expect(r.deployed).toBe(NEW_SHA);
  });
});
