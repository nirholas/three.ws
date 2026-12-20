import crypto from 'node:crypto';

export interface Download {
  name: string;
  mimeType: string;
  data: Buffer;
  expiresAt: number;
}

/**
 * Short-lived downloads for files a hosted tool call produces (optimize_model, convert_model).
 * Hosted clients cannot be handed a workspace path, and an embedded MCP resource ends up as an
 * opaque .bin in some clients (Claude Code saves it under ~/.claude). Files live in memory only,
 * behind an unguessable 128-bit token, for `ttlMs`; the oldest go first when the store is full.
 */
export class DownloadStore {
  private items = new Map<string, Download>();
  private bytes = 0;
  private sweeper: NodeJS.Timeout;

  constructor(
    readonly ttlMs = 15 * 60_000,
    private maxBytes = 256 * 1024 * 1024,
    private maxItems = 64,
  ) {
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }

  /** Keep a file; returns its token, or null when it is larger than the whole store. */
  put(name: string, mimeType: string, data: Buffer): { token: string; expiresAt: number } | null {
    if (data.length > this.maxBytes) return null;
    this.sweep();
    // Map iteration order is insertion order: evict the oldest until the new file fits.
    for (const [k, v] of this.items) {
      if (this.bytes + data.length <= this.maxBytes && this.items.size < this.maxItems) break;
      this.items.delete(k);
      this.bytes -= v.data.length;
    }
    const token = crypto.randomBytes(16).toString('base64url');
    const expiresAt = Date.now() + this.ttlMs;
    this.items.set(token, { name, mimeType, data, expiresAt });
    this.bytes += data.length;
    return { token, expiresAt };
  }

  get(token: string): Download | null {
    const d = this.items.get(token);
    if (!d) return null;
    if (d.expiresAt <= Date.now()) {
      this.items.delete(token);
      this.bytes -= d.data.length;
      return null;
    }
    return d;
  }

  sweep(): void {
    const now = Date.now();
    for (const [k, v] of this.items) {
      if (v.expiresAt > now) continue;
      this.items.delete(k);
      this.bytes -= v.data.length;
    }
  }

  close(): void {
    clearInterval(this.sweeper);
    this.items.clear();
    this.bytes = 0;
  }
}

/** A file name safe for a URL path segment and a Content-Disposition header. */
export function downloadName(uri: string): string {
  const base = uri.split('/').pop() || 'model.glb';
  return base.replace(/[^\w.-]+/g, '_').slice(0, 100) || 'model.glb';
}
