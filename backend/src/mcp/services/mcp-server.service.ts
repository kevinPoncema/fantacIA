import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  MCP_TOOL_REGISTRARS,
  type McpAuthenticatedUser,
  type McpToolRegistrar,
} from '../tools/mcp-tool-registrar.interface';

const MCP_SERVER_NAME = 'fantacia-mcp';
const MCP_SERVER_VERSION = '1.0.0';

@Injectable()
export class McpServerService {
  constructor(
    @Inject(MCP_TOOL_REGISTRARS)
    private readonly toolRegistrars: readonly McpToolRegistrar[],
  ) {}

  async handleHttpRequest(
    currentUser: McpAuthenticatedUser,
    request: Request,
    response: Response,
  ): Promise<void> {
    const server = this.createConfiguredServer(currentUser);
    const transport = this.createStatelessTransport();

    let hasCleanedUp = false;
    const cleanupResources = (): void => {
      if (hasCleanedUp) {
        return;
      }
      hasCleanedUp = true;
      void transport.close();
      void server.close();
    };
    response.once('close', cleanupResources);

    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } finally {
      if (response.writableEnded || response.destroyed) {
        cleanupResources();
      }
    }
  }

  createConfiguredServer(currentUser: McpAuthenticatedUser): McpServer {
    const server = new McpServer({
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
    });

    for (const registrar of this.toolRegistrars) {
      registrar.registerTools(server, currentUser);
    }

    return server;
  }

  private createStatelessTransport(): StreamableHTTPServerTransport {
    return new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
  }
}
