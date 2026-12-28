import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { TagService } from '../../shared/services/tag.service';
import { runMcpTool } from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

@Injectable()
export class TagMcpTools implements McpToolRegistrar {
  constructor(private readonly tagService: TagService) {}

  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void {
    server.registerTool(
      'list_tags',
      {
        title: 'Listar etiquetas',
        description: 'Lista las etiquetas disponibles para clasificar personajes.',
        inputSchema: {
          search: z.string().optional(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) => runMcpTool(() => this.tagService.listTags(params.search)),
    );

    server.registerTool(
      'create_tag',
      {
        title: 'Crear etiqueta',
        description: 'Crea una nueva etiqueta para categorizar personajes.',
        inputSchema: {
          name: z.string().min(1).max(50),
          slug: z.string().max(60).optional(),
        },
      },
      (params) => runMcpTool(() => this.tagService.createTag(params)),
    );

    server.registerTool(
      'delete_tag',
      {
        title: 'Eliminar etiqueta',
        description:
          'Elimina una etiqueta siempre que no esté asociada a personajes de otros usuarios.',
        inputSchema: {
          tagId: z.uuid(),
        },
        annotations: { destructiveHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.tagService.deleteTag(currentUser.userId, params.tagId),
        ),
    );
  }
}
