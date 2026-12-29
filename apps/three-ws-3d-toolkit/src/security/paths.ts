import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ToolError } from '../config.js';

/** True when `p` is `root` or lies inside it. Both must be absolute and normalized. */
export function isWithin(root: string, p: string): boolean {
  if (p === root) return true;
  const withSep = root.endsWith(path.sep) ? root : root + path.sep;
  return p.startsWith(withSep);
}

/**
 * The workspace sandbox. Every file the server reads or writes goes through here.
 * Rules: paths resolve against the root; the lexical path and the real path (after
 * following symlinks) must both stay inside the real root; outputs may not be symlinks.
 */
export class Workspace {
  readonly root: string;

  constructor(root: string) {
    this.root = fs.realpathSync(path.resolve(root));
  }

  /** Display form of an absolute path inside the workspace. */
  rel(abs: string): string {
    const r = path.relative(this.root, abs);
    return r === '' ? '.' : r.split(path.sep).join('/');
  }

  private lexical(p: string): string {
    if (typeof p !== 'string' || p.length === 0) throw new ToolError('Path is empty.', 'bad_path');
    if (p.includes('\0')) throw new ToolError('Path contains a NUL byte.', 'bad_path');
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(p) || p.startsWith('file:')) {
      throw new ToolError(`Expected a workspace path, got a URL: ${p}`, 'bad_path');
    }
    const abs = path.resolve(this.root, p);
    if (!isWithin(this.root, abs)) {
      throw new ToolError(`Path is outside the workspace root (${this.root}): ${p}`, 'outside_root');
    }
    return abs;
  }

  /** Resolve an existing regular file. Follows symlinks only if the target stays inside the root. */
  async resolveFile(p: string): Promise<string> {
    const abs = this.lexical(p);
    let real: string;
    try {
      real = await fsp.realpath(abs);
    } catch {
      throw new ToolError(`File not found: ${this.rel(abs)}`, 'not_found');
    }
    if (!isWithin(this.root, real)) {
      throw new ToolError(`Path resolves (through a symlink) outside the workspace root: ${p}`, 'outside_root');
    }
    const st = await fsp.stat(real);
    if (!st.isFile()) throw new ToolError(`Not a regular file: ${this.rel(abs)}`, 'not_file');
    return real;
  }

  /** Read a file inside the root with a size cap. */
  async readFile(p: string, maxBytes: number): Promise<{ abs: string; bytes: Uint8Array }> {
    const abs = await this.resolveFile(p);
    const fh = await fsp.open(abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const st = await fh.stat();
      if (st.size > maxBytes) {
        throw new ToolError(`File is ${st.size} bytes, over the ${maxBytes}-byte limit: ${this.rel(abs)}`, 'too_large');
      }
      const buf = Buffer.allocUnsafe(st.size);
      let off = 0;
      while (off < st.size) {
        const { bytesRead } = await fh.read(buf, off, st.size - off, off);
        if (bytesRead === 0) break;
        off += bytesRead;
      }
      return { abs, bytes: new Uint8Array(buf.buffer, buf.byteOffset, off) };
    } finally {
      await fh.close();
    }
  }

  /**
   * Resolve a path to write. The parent directory must exist (or is created inside the root),
   * its real path must be inside the root, and an existing target must not be a symlink.
   */
  async resolveOutput(p: string, opts: { overwrite?: boolean } = {}): Promise<string> {
    const abs = this.lexical(p);
    const dir = path.dirname(abs);
    await this.mkdirInside(dir);
    const realDir = await fsp.realpath(dir);
    if (!isWithin(this.root, realDir)) {
      throw new ToolError(`Output directory resolves outside the workspace root: ${p}`, 'outside_root');
    }
    const target = path.join(realDir, path.basename(abs));
    try {
      const st = await fsp.lstat(target);
      if (st.isSymbolicLink()) throw new ToolError(`Refusing to write through a symlink: ${this.rel(target)}`, 'symlink_output');
      if (!st.isFile()) throw new ToolError(`Output path exists and is not a file: ${this.rel(target)}`, 'bad_output');
      if (!opts.overwrite) {
        throw new ToolError(`Output file already exists: ${this.rel(target)}. Pass overwrite: true to replace it.`, 'exists');
      }
    } catch (e) {
      if (e instanceof ToolError) throw e;
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    return target;
  }

  private async mkdirInside(dir: string): Promise<void> {
    // Walk up to the nearest existing ancestor and check its real path before creating anything.
    let probe = dir;
    while (!fs.existsSync(probe)) {
      const up = path.dirname(probe);
      if (up === probe) break;
      probe = up;
    }
    const real = await fsp.realpath(probe);
    if (!isWithin(this.root, real)) {
      throw new ToolError(`Output directory resolves outside the workspace root: ${this.rel(dir)}`, 'outside_root');
    }
    await fsp.mkdir(dir, { recursive: true });
  }

  /** Write bytes atomically (temp file + rename) to a path returned by resolveOutput. */
  async writeFile(target: string, bytes: Uint8Array): Promise<void> {
    const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`);
    const fh = await fsp.open(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o644);
    try {
      await fh.writeFile(bytes);
      await fh.sync();
    } finally {
      await fh.close();
    }
    try {
      await fsp.rename(tmp, target);
    } catch (e) {
      await fsp.rm(tmp, { force: true });
      throw e;
    }
  }

  /**
   * List files under a workspace directory, depth-first, without following symlinks.
   * Skips dependency and build folders. Returns workspace-relative paths.
   */
  async walk(dir: string, opts: { match: (name: string) => boolean; max: number; skip?: string[] }): Promise<{ files: string[]; truncated: boolean }> {
    const abs = this.lexical(dir);
    let real: string;
    try {
      real = await fsp.realpath(abs);
    } catch {
      throw new ToolError(`Folder not found: ${dir}`, 'not_found');
    }
    if (!isWithin(this.root, real)) throw new ToolError(`Folder resolves outside the workspace root: ${dir}`, 'outside_root');
    if (!(await fsp.stat(real)).isDirectory()) throw new ToolError(`Not a folder: ${dir}`, 'not_dir');
    const skip = new Set(opts.skip ?? ['node_modules', '.git', 'dist', 'build', '.next', '.cache', 'coverage', '.turbo', '.vercel']);
    const files: string[] = [];
    let truncated = false;
    const visit = async (d: string): Promise<void> => {
      const entries = (await fsp.readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (files.length >= opts.max) {
          truncated = true;
          return;
        }
        const p = path.join(d, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) {
          if (!skip.has(e.name) && !e.name.startsWith('.')) await visit(p);
        } else if (e.isFile() && opts.match(e.name)) {
          files.push(this.rel(p));
        }
      }
    };
    await visit(real);
    return { files, truncated };
  }
}

/**
 * A workspace that refuses every file operation with one explanation. Used when the only root
 * available is too broad (e.g. the home directory): tools that take https URLs still work.
 */
export class BlockedWorkspace extends Workspace {
  constructor(
    root: string,
    private readonly problem: string,
  ) {
    super(root);
  }
  private fail(): never {
    throw new ToolError(this.problem, 'bad_root');
  }
  override async resolveFile(_p: string): Promise<string> {
    return this.fail();
  }
  override async readFile(_p: string, _maxBytes: number): Promise<{ abs: string; bytes: Uint8Array }> {
    return this.fail();
  }
  override async resolveOutput(_p: string, _opts: { overwrite?: boolean } = {}): Promise<string> {
    return this.fail();
  }
  override async writeFile(_target: string, _bytes: Uint8Array): Promise<void> {
    return this.fail();
  }
  override async walk(_dir: string, _opts: { match: (name: string) => boolean; max: number; skip?: string[] }): Promise<{ files: string[]; truncated: boolean }> {
    return this.fail();
  }
}
