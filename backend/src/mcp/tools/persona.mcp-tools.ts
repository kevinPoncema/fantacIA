import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PersonaService } from '../../shared/services/persona.service';
import { runMcpTool } from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

@Injectable()
export class PersonaMcpTools implements McpToolRegistrar {
  constructor(private readonly personaService: PersonaService) {}

  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void {
    server.registerTool(
      'list_personas',
      {
        title: 'Listar perfiles Persona',
        description:
          'Lista todos los perfiles de identidad en la ficción (Persona) del usuario autenticado.',
        annotations: { readOnlyHint: true },
      },
      () => runMcpTool(() => this.personaService.listPersonas(currentUser.userId)),
    );

    server.registerTool(
      'get_persona',
      {
        title: 'Obtener perfil Persona',
        description:
          'Obtiene el detalle de una Persona perteneciente al usuario autenticado.',
        inputSchema: {
          personaId: z.uuid(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.personaService.getPersona(currentUser.userId, params.personaId),
        ),
    );

    server.registerTool(
      'create_persona',
      {
        title: 'Crear perfil Persona',
        description:
          'Crea un nuevo perfil ficticio (Persona) para el usuario autenticado.',
        inputSchema: {
          name: z.string().min(1).max(80),
          pronouns: z.string().max(40).nullable().optional(),
          description: z.string().nullable().optional(),
        },
      },
      (params) =>
        runMcpTool(() =>
          this.personaService.createPersona(currentUser.userId, params),
        ),
    );

    server.registerTool(
      'update_persona',
      {
        title: 'Actualizar perfil Persona',
        description:
          'Actualiza una Persona del usuario autenticado sin alterar snapshots de chats ya creados.',
        inputSchema: {
          personaId: z.uuid(),
          name: z.string().min(1).max(80).optional(),
          pronouns: z.string().max(40).nullable().optional(),
          description: z.string().nullable().optional(),
        },
      },
      ({ personaId, ...updates }) =>
        runMcpTool(() =>
          this.personaService.updatePersona(
            currentUser.userId,
            personaId,
            updates,
          ),
        ),
    );

    server.registerTool(
      'delete_persona',
      {
        title: 'Eliminar perfil Persona',
        description:
          'Elimina una Persona del usuario autenticado (los chats existentes conservan su personaSnapshot).',
        inputSchema: {
          personaId: z.uuid(),
        },
        annotations: { destructiveHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.personaService.deletePersona(currentUser.userId, params.personaId),
        ),
    );
  }
}
