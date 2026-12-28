import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuthService } from '../../shared/services/auth.service';
import { runMcpTool } from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

@Injectable()
export class ProfileMcpTools implements McpToolRegistrar {
  constructor(private readonly authService: AuthService) {}

  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void {
    server.registerTool(
      'get_my_profile',
      {
        title: 'Obtener mi perfil',
        description:
          'Obtiene los datos públicos del perfil del usuario autenticado (sin contraseña ni claves).',
        annotations: { readOnlyHint: true },
      },
      () => runMcpTool(() => this.authService.getCurrentUser(currentUser.userId)),
    );

    server.registerTool(
      'update_my_profile',
      {
        title: 'Actualizar mi perfil',
        description:
          'Actualiza el nombre de usuario o la URL de avatar del perfil del usuario autenticado.',
        inputSchema: {
          username: z.string().min(1).max(50).optional(),
          avatarUrl: z.string().nullable().optional(),
        },
      },
      (params) =>
        runMcpTool(() =>
          this.authService.updateCurrentUser(currentUser.userId, params),
        ),
    );
  }
}
