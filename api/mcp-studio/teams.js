// three.ws 3D Studio for teams: remote MCP server for Grok Bot (Slack and
// Microsoft Teams) and any MCP client.
//
//   POST /api/mcp-studio/teams              JSON-RPC (initialize, tools/list, tools/call)
//   POST /api/mcp-studio/teams?auth=oauth   the same, answering 401 until signed in
//
// A crypto-free, workflow-shaped front door on the free studio: create, edit,
// restyle, game-ready, rig and animate, printable, posters, turntables, AR and
// the workspace's own model list. Everything lives in ../_mcp-studio/teams/.
// Docs: docs/grok-bot-3d-studio.md.
import { teamsHandler } from '../_mcp-studio/teams/handler.js';

export default teamsHandler();
