import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { BackupService } from '../../shared/services/backup.service';
import { runMcpTool } from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

@Injectable()
export class BackupMcpTools implements McpToolRegistrar {
  constructor(private readonly backupService: BackupService) {}

  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void {
    server.registerTool(
      'export_character',
      {
        title: 'Exportar personaje a JSON',
        description:
          'Exporta un personaje público o propio junto con sus etiquetas y lorebooks (sin secretos).',
        inputSchema: {
          characterId: z.uuid(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.backupService.exportCharacter(
            currentUser.userId,
            params.characterId,
          ),
        ),
    );

    server.registerTool(
      'export_chat',
      {
        title: 'Exportar chat a JSON',
        description:
          'Exporta una conversación o partida propia autocontenida en JSON (sin secretos).',
        inputSchema: {
          chatId: z.uuid(),
          includeInvalidated: z.boolean().optional(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.backupService.exportChat(
            currentUser.userId,
            params.chatId,
            params.includeInvalidated ?? false,
          ),
        ),
    );

    server.registerTool(
      'export_full_backup',
      {
        title: 'Exportar respaldo completo',
        description:
          'Exporta todos los datos lógicos del usuario autenticado excluyendo credenciales, sesiones y password_hash.',
        inputSchema: {
          includeInvalidated: z.boolean().optional(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.backupService.exportFullBackup(
            currentUser.userId,
            params.includeInvalidated ?? false,
          ),
        ),
    );

    server.registerTool(
      'import_backup',
      {
        title: 'Importar respaldo JSON',
        description:
          'Importa un respaldo JSON validado (character, chat o full_backup) regenerando todos los UUIDs sin colisiones.',
        inputSchema: {
          payload: z.record(z.string(), z.unknown()),
        },
      },
      (params) =>
        runMcpTool(() =>
          this.backupService.importBackup(currentUser.userId, params.payload),
        ),
    );
  }
}
