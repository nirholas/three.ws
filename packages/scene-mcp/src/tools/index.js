// Every tool this server registers, in the order it lists them. Free of the MCP
// SDK, so a host that mounts these tools (three.ws /mcp/3d) can import them.

import { def as composeScene } from './compose-scene.js';
import { def as getScene } from './get-scene.js';
import { def as listScenes } from './list-scenes.js';
import { def as exportScene } from './export-scene.js';
import { def as buildWorld } from './build-world.js';

export const TOOLS = [composeScene, getScene, listScenes, exportScene, buildWorld];
