import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { LorebookService } from '../../shared/services/lorebook.service';
import { runMcpTool } from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

@Injectable()
export class LorebookMcpTools implements McpToolRegistrar {
  constructor(private readonly lorebookService: LorebookService) {}

  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void {
    server.registerTool(
      'list_lorebook_entries',
      {
        title: 'Listar reglas de mundo (Lorebook)',
        description:
          'Lista las entradas de lorebook de un personaje público o propio.',
        inputSchema: {
          characterId: z.uuid(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.lorebookService.listEntries(
            currentUser.userId,
            params.characterId,
          ),
        ),
    );

    server.registerTool(
      'create_lorebook_entry',
      {
        title: 'Crear regla de mundo (Lorebook)',
        description:
          'Crea una nueva entrada de lorebook en un personaje perteneciente al usuario autenticado.',
        inputSchema: {
          characterId: z.uuid(),
          title: z.string().min(1).max(120),
          content: z.string().min(1),
          keywords: z.array(z.string()).optional(),
          priority: z.number().int().optional(),
          isEnabled: z.boolean().optional(),
        },
      },
      ({ characterId, ...dto }) =>
        runMcpTool(() =>
          this.lorebookService.createEntry(
            currentUser.userId,
            characterId,
            dto,
          ),
        ),
    );

    server.registerTool(
      'update_lorebook_entry',
      {
        title: 'Actualizar regla de mundo (Lorebook)',
        description:
          'Edita una entrada de lorebook de un personaje perteneciente al usuario autenticado.',
        inputSchema: {
          characterId: z.uuid(),
          entryId: z.uuid(),
          title: z.string().min(1).max(120).optional(),
          content: z.string().min(1).optional(),
          keywords: z.array(z.string()).optional(),
          priority: z.number().int().optional(),
          isEnabled: z.boolean().optional(),
        },
      },
      ({ characterId, entryId, ...dto }) =>
        runMcpTool(() =>
          this.lorebookService.updateEntry(
            currentUser.userId,
            characterId,
            entryId,
            dto,
          ),
        ),
    );

    server.registerTool(
      'delete_lorebook_entry',
      {
        title: 'Eliminar regla de mundo (Lorebook)',
        description:
          'Elimina una entrada de lorebook de un personaje perteneciente al usuario autenticado.',
        inputSchema: {
          characterId: z.uuid(),
          entryId: z.uuid(),
        },
        annotations: { destructiveHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.lorebookService.deleteEntry(
            currentUser.userId,
            params.characterId,
            params.entryId,
          ),
        ),
    );
  }
}
