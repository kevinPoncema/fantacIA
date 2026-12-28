import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

export const MCP_TOOL_REGISTRARS = Symbol('MCP_TOOL_REGISTRARS');

export interface McpAuthenticatedUser {
  userId: string;
  username: string;
}

export interface McpToolRegistrar {
  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void;
}
