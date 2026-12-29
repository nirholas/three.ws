import fs from 'node:fs';
import path from 'node:path';
import { chromium as playwright, type Browser } from 'playwright-core';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { RenderEngine } from '../../src/render/engine.js';
import { tmpWorkspace } from '../helpers.js';

const t = tmpWorkspace('engine-');
afterAll(() => t.cleanup());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Stands in for a Chromium whose host does not allow its sandbox: it writes down how it was called and exits.
const calls = path.join(t.dir, 'calls.txt');
const chromium = path.join(t.dir, 'chromium.sh');
fs.writeFileSync(chromium, `#!/bin/sh\necho "$*" >> '${calls}'\necho "$CHROMIUM_SAYS" >&2\nexit 1\n`, { mode: 0o755 });

async function launch(mode: 'local' | 'remote', says = 'No usable sandbox!') {
  fs.rmSync(calls, { force: true });
  vi.stubEnv('CHROMIUM_SAYS', says);
  const engine = new RenderEngine({ ...t.ctx.config, mode, chromiumPath: chromium });
  const error = await engine.getBrowser().then(
    () => null,
    (e: Error & { code?: string }) => e,
  );
  return { code: error?.code, message: error?.message ?? '', runs: fs.readFileSync(calls, 'utf8').trim().split('\n') };
}

describe.skipIf(process.platform === 'win32')('the Chromium sandbox', () => {
  it.each(['local', 'remote'] as const)('%s mode never drops it on its own, and says how to', async (mode) => {
    vi.stubEnv('THREE_WS_3D_NO_SANDBOX', '');
    const { message, runs } = await launch(mode);
    expect(runs).toHaveLength(1);
    expect(runs[0]).not.toContain('--no-sandbox');
    expect(message).toMatch(/does not let it start its sandbox.*THREE_WS_3D_NO_SANDBOX=1/);
    expect(message).not.toMatch(/install-browser/);
  });

  it.each([
    "[7:7:1229/071959.8:FATAL:sandbox/linux/suid/client/setuid_sandbox_host.cc:172] The SUID sandbox helper binary was found, but is not configured correctly. Rather than run without sandboxing I'm aborting now.",
    'The setuid sandbox is not running as root. Common causes:',
    'Failed to move to new namespace: PID namespaces supported, Network namespace supported, but failed: errno = Operation not permitted',
    '[7:7:1229/071959.8:FATAL:credentials.cc(127)] Check failed: . : Permission denied (13)',
  ])('is reported as the cause when Chromium stops with: %s', async (says) => {
    vi.stubEnv('THREE_WS_3D_NO_SANDBOX', '');
    const { code, message } = await launch('remote', says);
    expect(code).toBe('no_sandbox');
    expect(message).toMatch(/THREE_WS_3D_NO_SANDBOX=1/);
    expect(message).not.toMatch(/install-browser/);
  });

  it('is not blamed when Chromium stops for another reason', async () => {
    vi.stubEnv('THREE_WS_3D_NO_SANDBOX', '');
    const { code } = await launch('remote', 'error while loading shared libraries: libnss3.so: cannot open shared object file');
    expect(code).toBe('no_browser');
  });

  it('is off when THREE_WS_3D_NO_SANDBOX=1', async () => {
    vi.stubEnv('THREE_WS_3D_NO_SANDBOX', '1');
    const { runs } = await launch('remote');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toContain('--no-sandbox');
  });
});

describe('the browsers tried when none is named', () => {
  const SYSTEM = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
  const noSandbox = 'browserType.launch: Target page, context or browser has been closed\nChromium sandboxing failed!';

  /** Launch with SYSTEM as the installed browsers; `failures` maps an executable to the error it stops with. */
  async function launchAny(failures: Record<string, string>) {
    vi.stubEnv('THREE_WS_3D_NO_SANDBOX', '');
    vi.stubEnv('THREE_WS_3D_CHROMIUM', '');
    vi.spyOn(fs, 'existsSync').mockImplementation((p) => SYSTEM.includes(String(p)));
    const tried: Array<[string, boolean | undefined]> = [];
    vi.spyOn(playwright, 'launch').mockImplementation(async (o) => {
      const exe = o?.executablePath ?? 'bundled';
      tried.push([exe, o?.chromiumSandbox]);
      if (failures[exe]) throw new Error(failures[exe]);
      return { on: () => {} } as unknown as Browser;
    });
    const engine = new RenderEngine({ ...t.ctx.config, chromiumPath: undefined });
    const error = await engine.getBrowser().then(
      () => null,
      (e: Error & { code?: string }) => e,
    );
    return { error, tried, sandboxed: engine.isSandboxed };
  }

  it('an installed Chrome is used, sandboxed, when the bundled browser cannot start its sandbox', async () => {
    const { error, tried, sandboxed } = await launchAny({ bundled: noSandbox });
    expect(error).toBeNull();
    expect(sandboxed).toBe(true);
    expect(tried).toEqual([
      ['bundled', true],
      [SYSTEM[0], true],
    ]);
  });

  it('the sandbox is reported once every browser has failed, whatever stopped the others', async () => {
    const { error, tried } = await launchAny({ bundled: noSandbox, [SYSTEM[0]]: noSandbox, [SYSTEM[1]]: 'spawn EACCES' });
    expect(tried).toEqual([
      ['bundled', true],
      [SYSTEM[0], true],
      [SYSTEM[1], true],
    ]);
    expect(error?.code).toBe('no_sandbox');
    expect(error?.message).toMatch(/--chromium or THREE_WS_3D_CHROMIUM/);
    expect(error?.message).toContain('playwright chromium: could not start its sandbox');
    expect(error?.message).toContain(`${SYSTEM[1]}: spawn EACCES`);
  });

  it('a missing browser is still reported as missing', async () => {
    const missing = "browserType.launch: Executable doesn't exist";
    const { error } = await launchAny({ bundled: missing, [SYSTEM[0]]: missing, [SYSTEM[1]]: missing });
    expect(error?.code).toBe('no_browser');
    expect(error?.message).toMatch(/install-browser/);
  });
});
