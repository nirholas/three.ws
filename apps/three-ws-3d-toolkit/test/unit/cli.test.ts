import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HttpOptions } from '../../src/http/server.js';

const startHttp = vi.hoisted(() => vi.fn());
vi.mock('../../src/http/server.js', () => ({ startHttp }));

const argv = process.argv;
afterEach(() => {
  process.argv = argv;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Run the command with these arguments: the options the HTTP server was started with, or how the command stopped. */
async function cli(args: string[], env = '') {
  vi.stubEnv('THREE_WS_3D_TRUST_PROXY', env);
  let stderr = '';
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => {
    stderr += s;
    return true;
  });
  vi.spyOn(process, 'on').mockReturnValue(process);
  process.argv = [argv[0], 'cli.js', ...args];
  vi.resetModules();
  return new Promise<{ http?: HttpOptions; exit?: number; stderr: string }>((resolve, reject) => {
    // The first exit throws, to stop the command where a real one would; its own handler for that exits again.
    vi.spyOn(process, 'exit')
      .mockImplementation(() => undefined as never)
      .mockImplementationOnce((code) => {
        resolve({ exit: Number(code), stderr });
        throw new Error('exit');
      });
    startHttp.mockReset().mockImplementation(async (_config: unknown, http: HttpOptions) => {
      resolve({ http, stderr });
      return { url: 'http://127.0.0.1:0/mcp', close: async () => {} };
    });
    import('../../src/cli.js').catch(reject);
  });
}

describe('--trust-proxy', () => {
  it.each([
    [[], '', false],
    [['--trust-proxy'], '', true],
    [['--trust-proxy=true'], '', true],
    [['--trust-proxy=1'], '', true],
    [['--trust-proxy=cloudflare'], '', 'cloudflare'],
    [['--trust-proxy=Cloudflare'], '', 'cloudflare'],
    [['--trust-proxy=false'], '1', false],
    [[], '1', true],
    [[], 'TRUE', true],
    [[], 'cloudflare', 'cloudflare'],
    [[], '0', false],
  ] as const)('%j with THREE_WS_3D_TRUST_PROXY=%j is %j', async (args, env, expected) => {
    const { http } = await cli(['--remote', ...args], env);
    expect(http?.trustProxy).toBe(expected);
  });

  it.each([
    [['--trust-proxy=cloudflair'], '', /^--trust-proxy must be true, false or cloudflare \(got "cloudflair"\)/],
    [['--trust-proxy='], '', /^--trust-proxy must be/],
    [[], 'yes', /^THREE_WS_3D_TRUST_PROXY must be .*\(got "yes"\)/],
  ] as const)('%j with THREE_WS_3D_TRUST_PROXY=%j stops with a message', async (args, env, said) => {
    const { exit, stderr } = await cli(['--remote', ...args], env);
    expect(exit).toBe(2);
    expect(stderr).toMatch(said);
    expect(startHttp).not.toHaveBeenCalled();
  });
});
