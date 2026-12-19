import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeConfig, type ToolkitConfig } from '../src/config.js';
import { Workspace } from '../src/security/paths.js';
import type { ToolContext } from '../src/io/source.js';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURES = path.join(REPO, 'test', 'fixtures');

/** A context whose workspace root is the fixtures folder. */
export function fixtureContext(overrides: Partial<ToolkitConfig> = {}): ToolContext {
  const config = { ...makeConfig({ root: FIXTURES }), ...overrides };
  return { config, workspace: config.root ? new Workspace(config.root) : null };
}

export function tmpWorkspace(prefix = 'tk-'): { dir: string; ctx: ToolContext; cleanup: () => void } {
  const base = path.join(REPO, 'test', '.tmp');
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, prefix));
  const config = makeConfig({ root: dir });
  return { dir, ctx: { config, workspace: new Workspace(dir) }, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

export function osTmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tk-outside-'));
}
