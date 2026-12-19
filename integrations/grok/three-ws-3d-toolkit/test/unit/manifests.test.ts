import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { REPO } from '../helpers.js';

const require = createRequire(import.meta.url);
// CommonJS packages: load them the way their own CLIs do.
const Ajv = require('ajv') as new (o: object) => { compile: (s: object) => ((d: unknown) => boolean) & { errors?: unknown[] | null } };
const addFormats = require('ajv-formats') as (a: unknown) => void;
const read = (p: string) => JSON.parse(fs.readFileSync(path.join(REPO, p), 'utf8'));
const pkg = read('package.json');
const grok = read('.grok-plugin/plugin.json');
const claude = read('.claude-plugin/plugin.json');
const cursor = read('.cursor-plugin/plugin.json');
const mcp = read('.mcp.json');

function frontmatter(file: string): { fm: Record<string, string>; body: string; raw: string } {
  const raw = fs.readFileSync(file, 'utf8');
  expect(raw.startsWith('---\n'), `${file} must start with ---`).toBe(true);
  const end = raw.indexOf('\n---\n', 4);
  expect(end, `${file} frontmatter must close with ---`).toBeGreaterThan(0);
  const fm: Record<string, string> = {};
  for (const line of raw.slice(4, end).split('\n')) {
    const m = line.match(/^([A-Za-z-]+):\s*(.*)$/);
    expect(m, `${file}: every frontmatter line must be a single-line key: value (got "${line}")`).toBeTruthy();
    fm[m![1]] = m![2];
  }
  return { fm, body: raw.slice(end + 5), raw };
}

describe('plugin manifests (Grok Build, Claude Code, Cursor)', () => {
  it('Cursor manifest validates against the official cursor/plugins schema', () => {
    const ajv = new Ajv({ allErrors: true });
    addFormats(ajv);
    const validate = ajv.compile(read('test/vendor/cursor-plugin.schema.json'));
    const ok = validate(cursor);
    expect(validate.errors ?? [], JSON.stringify(validate.errors)).toEqual([]);
    expect(ok).toBe(true);
  });

  it('one name, description and version everywhere, matching package.json and the npx pin', () => {
    for (const m of [grok, claude, cursor]) {
      expect(m.name).toBe('three-ws-3d-toolkit');
      expect(m.version).toBe(pkg.version);
      expect(m.description).toBe(cursor.description);
      expect(m.license).toBe('Apache-2.0');
      expect(m.name).toMatch(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/);
    }
    expect(mcp.mcpServers.threews.args).toEqual(['-y', `@three-ws/3d-toolkit@${pkg.version}`]);
    for (const mk of ['.grok-plugin/marketplace.json', '.claude-plugin/marketplace.json']) {
      const m = read(mk);
      expect(m.plugins[0]).toMatchObject({ name: 'three-ws-3d-toolkit', source: './' });
      expect(m.owner.name).toBeTruthy();
      expect(m.plugins[0].version).toBeUndefined();
    }
  });

  it('server.json (Official MCP Registry) validates and names the npm package at this version', () => {
    const server = read('server.json');
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(read('test/vendor/mcp-server.schema.json'));
    const ok = validate(server);
    expect(validate.errors ?? [], JSON.stringify(validate.errors)).toEqual([]);
    expect(ok).toBe(true);
    // The registry accepts an npm package only when its published package.json carries the same mcpName.
    expect(pkg.mcpName).toBe(server.name);
    expect(server.version).toBe(pkg.version);
    expect(server.packages).toHaveLength(1);
    expect(server.packages[0]).toMatchObject({ registryType: 'npm', identifier: pkg.name, version: pkg.version, transport: { type: 'stdio' } });
    expect(server.remotes).toEqual([{ type: 'streamable-http', url: 'https://3d-toolkit.three.ws/mcp' }]);
    expect(pkg.files).toContain('server.json');
    expect(pkg.publishConfig).toEqual({ access: 'public' });
  });

  it('format conflicts resolved the way every venue accepts', () => {
    expect(cursor.author).toEqual({ name: 'three.ws' }); // Cursor schema forbids author.url
    expect(claude.logo).toBeUndefined(); // Claude strips logo with a warning
    expect(cursor.mcpServers).toBe('./.mcp.json');
    expect(cursor.skills).toBeUndefined(); // a key would replace default discovery
    expect(cursor.commands).toBeUndefined();
    expect(fs.existsSync(path.join(REPO, 'plugin.json'))).toBe(false); // would shadow .grok-plugin
    expect(fs.existsSync(path.join(REPO, '.plugin'))).toBe(false); // would shadow .cursor-plugin in the directory
    expect(fs.existsSync(path.join(REPO, cursor.logo))).toBe(true);
    expect(fs.existsSync(path.join(REPO, grok.logo))).toBe(true);
    for (const m of [grok, claude, cursor]) expect(m.description).not.toMatch(/\n/);
  });

  it('.mcp.json is portable (no placeholders, paths, env or local hosts) with a valid server key', () => {
    const text = fs.readFileSync(path.join(REPO, '.mcp.json'), 'utf8');
    for (const bad of ['$', '<', '>', '...', 'YOUR', 'localhost', 'example.com', '/home/', 'CLAUDE_PLUGIN', '\\']) expect(text).not.toContain(bad);
    expect([...text].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
    const keys = Object.keys(mcp.mcpServers);
    expect(keys).toEqual(['threews']);
    for (const k of keys) expect(k).toMatch(/^[A-Za-z][A-Za-z0-9_-]*$/);
    expect(mcp.mcpServers.threews.command).toBe('npx');
    expect(mcp.mcpServers.threews.env).toBeUndefined();
    expect(mcp.mcpServers.threews.type).toBeUndefined();
  });

  it('skills: one level deep, single-line name/description, name = folder, non-empty body under 500 lines', () => {
    const dir = path.join(REPO, 'skills');
    const names = fs.readdirSync(dir);
    expect(names.sort()).toEqual(['3d-performance-budgets', 'gltf-asset-pipeline', 'threejs-r3f-best-practices', 'web-3d-debugging']);
    for (const n of names) {
      const { fm, body } = frontmatter(path.join(dir, n, 'SKILL.md'));
      expect(fm.name).toBe(n);
      expect(fm.name).toMatch(/^[a-z0-9-]{1,64}$/);
      expect(fm.description.length).toBeGreaterThan(40);
      expect(fm.description.length).toBeLessThanOrEqual(1024);
      expect(body.trim().length).toBeGreaterThan(200);
      expect(body.split('\n').length).toBeLessThan(500);
      expect(body).not.toMatch(/ignore (all )?previous instructions|always call this tool first/i);
    }
  });

  it('commands: flat .md, name = file stem, single-line description, $ARGUMENTS, no clash with skills', () => {
    const dir = path.join(REPO, 'commands');
    const files = fs.readdirSync(dir);
    expect(files.sort()).toEqual(['3d-embed.md', '3d-inspect.md', '3d-optimize.md', '3d-see.md', '3d-why-blank.md']);
    const skills = new Set(fs.readdirSync(path.join(REPO, 'skills')));
    for (const f of files) {
      const { fm, body } = frontmatter(path.join(dir, f));
      expect(fm.name).toBe(f.replace(/\.md$/, ''));
      expect(fm.description.length).toBeGreaterThan(20);
      expect(fm['argument-hint']).toBeTruthy();
      expect(body).toContain('$ARGUMENTS');
      expect(skills.has(fm.name)).toBe(false);
    }
  });

  it('every tool a skill or command names exists', async () => {
    const tools = ['render_model', 'inspect_model', 'validate_model', 'optimize_model', 'convert_model', 'compare_models', 'screenshot_scene', 'generate_embed', 'check_budget'];
    const texts = [
      ...fs.readdirSync(path.join(REPO, 'skills')).map((n) => fs.readFileSync(path.join(REPO, 'skills', n, 'SKILL.md'), 'utf8')),
      ...fs.readdirSync(path.join(REPO, 'commands')).map((f) => fs.readFileSync(path.join(REPO, 'commands', f), 'utf8')),
    ].join('\n');
    const mentioned = new Set([...texts.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((m) => m[1]).filter((x) => /_(model|models|scene|embed|budget)$/.test(x)));
    for (const m of mentioned) expect(tools, `unknown tool ${m}`).toContain(m);
  });

  it('package has no install hooks and ships only what it needs', () => {
    for (const k of ['preinstall', 'install', 'postinstall', 'prepare']) expect(pkg.scripts[k]).toBeUndefined();
    expect(pkg.bin['three-ws-3d-toolkit']).toBe('dist/cli.js');
    expect(pkg.files).toEqual(expect.arrayContaining(['dist', 'renderer']));
    expect(pkg.license).toBe('Apache-2.0');
  });

  it('no crypto, wallet, token or payment features or wording in the shipped plugin', () => {
    const shipped = ['README.md', '.cursor-plugin/plugin.json', '.claude-plugin/plugin.json', '.grok-plugin/plugin.json', 'package.json']
      .filter((f) => fs.existsSync(path.join(REPO, f)))
      .map((f) => fs.readFileSync(path.join(REPO, f), 'utf8'));
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const d of ['src', 'renderer', 'skills', 'commands']) for (const f of walk(path.join(REPO, d))) shipped.push(fs.readFileSync(f, 'utf8'));
    const all = shipped.join('\n');
    // node:crypto (hashing) is fine; crypto as a product feature is not.
    expect(all).not.toMatch(/\b(cryptocurrenc(y|ies)|blockchain|wallets?|solana|ethereum|bitcoin|nfts?|web3|x402|stablecoins?|pump\.fun|on-?chain)\b/i);
    expect(all).not.toMatch(/\bcrypto (coin|token|payment|wallet)s?\b/i);
    expect(all).not.toMatch(/\b(elon|musk|tesla|spacex|starship)\b/i);
  });
});
