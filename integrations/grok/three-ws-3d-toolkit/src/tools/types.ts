import type { ToolContext } from '../io/source.js';
import type { RenderEngine } from '../render/engine.js';

export interface ToolImage {
  data: Buffer;
  mimeType: 'image/png' | 'image/webp' | 'image/gif' | 'image/jpeg';
}

/** What every tool returns; the server turns it into MCP content. */
export interface ToolOutput {
  text: string;
  data?: Record<string, unknown>;
  images?: ToolImage[];
  /** Binary results returned inline (remote mode has no workspace to write to). */
  blobs?: Array<{ uri: string; mimeType: string; data: Buffer }>;
}

export interface ToolEnv extends ToolContext {
  engine: RenderEngine;
}
