import { Console } from 'node:console';

const METHODS = ['log', 'info', 'debug', 'trace', 'dir', 'dirxml', 'table', 'warn', 'error', 'group', 'groupCollapsed', 'groupEnd', 'count', 'countReset', 'time', 'timeEnd', 'timeLog', 'assert'] as const;

/**
 * In stdio mode stdout is the MCP channel: anything else written there breaks the protocol for
 * strict clients. Send every console method to stderr, so no dependency (glTF-Transform logs with
 * console.info, for example) can write to stdout.
 */
export function routeConsoleToStderr(): void {
  const toStderr = new Console({ stdout: process.stderr, stderr: process.stderr });
  const target = console as unknown as Record<string, unknown>;
  const source = toStderr as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const m of METHODS) target[m] = source[m].bind(toStderr);
}
