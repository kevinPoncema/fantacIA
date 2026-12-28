import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CharacterService } from '../../shared/services/character.service';
import { runMcpTool } from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

const chatModeSchema = z.enum(['standard_chat', 'roleplay_game']);
const visibilitySchema = z.enum(['public', 'private']);
const statusSchema = z.enum(['active', 'archived']);
const avatarSourceSchema = z.enum(['external_url', 's3_storage', 'ai_generated']);
const imageGenerationMetaSchema = z.object({
  subjectPresentation: z.enum(['male', 'female', 'non_binary']),
  description: z.string().nullable().optional(),
  styleKey: z.enum([
    'classic_bw_manga',
    'flat_color_line_art',
    'vibrant_cartoon',
  ]),
  referenceImageReference: z.string().nullable().optional(),
});

@Injectable()
export class CharacterMcpTools implements McpToolRegistrar {
  constructor(private readonly characterService: CharacterService) {}

  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void {
    server.registerTool(
      'list_characters',
      {
        title: 'Listar personajes',
        description:
          'Lista personajes públicos activos y/o propios del usuario autenticado con filtros opcionales.',
        inputSchema: {
          scope: z.enum(['all', 'public', 'mine']).optional(),
          status: statusSchema.optional(),
          suggestedMode: chatModeSchema.optional(),
          tagSlugs: z.array(z.string().min(1)).optional(),
          search: z.string().optional(),
          page: z.number().int().min(1).max(10_000).optional(),
          limit: z.number().int().min(1).max(100).optional(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.characterService.listCharacters({
            userId: currentUser.userId,
            scope: params.scope,
            status: params.status,
            suggestedMode: params.suggestedMode,
            tagSlugs: params.tagSlugs,
            search: params.search,
            page: params.page,
            limit: params.limit,
          }),
        ),
    );

    server.registerTool(
      'get_character',
      {
        title: 'Obtener ficha de personaje',
        description:
          'Obtiene la ficha completa de un personaje público o propio (los privados ajenos son rechazados).',
        inputSchema: {
          characterId: z.uuid(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.characterService.getCharacter(
            currentUser.userId,
            params.characterId,
          ),
        ),
    );

    server.registerTool(
      'create_character',
      {
        title: 'Crear personaje',
        description:
          'Crea un nuevo personaje perteneciente al usuario autenticado.',
        inputSchema: {
          name: z.string().min(1).max(80),
          introduction: z.string().min(1),
          personality: z.string().min(1),
          welcomeMessage: z.string().min(1),
          suggestedMode: chatModeSchema,
          visibility: visibilitySchema,
          allowDerivatives: z.boolean().optional(),
          avatarSource: avatarSourceSchema,
          avatarReference: z.string().min(1),
          imageGenerationMeta: imageGenerationMetaSchema.nullable().optional(),
          tagIds: z.array(z.uuid()).optional(),
        },
      },
      (params) =>
        runMcpTool(() =>
          this.characterService.createCharacter(currentUser.userId, params),
        ),
    );

    server.registerTool(
      'update_character',
      {
        title: 'Actualizar personaje',
        description:
          'Edita un personaje creado por el usuario autenticado (reemplaza etiquetas si se envía tagIds).',
        inputSchema: {
          characterId: z.uuid(),
          name: z.string().min(1).max(80).optional(),
          introduction: z.string().min(1).optional(),
          personality: z.string().min(1).optional(),
          welcomeMessage: z.string().min(1).optional(),
          suggestedMode: chatModeSchema.optional(),
          visibility: visibilitySchema.optional(),
          allowDerivatives: z.boolean().optional(),
          avatarSource: avatarSourceSchema.optional(),
          avatarReference: z.string().min(1).optional(),
          imageGenerationMeta: imageGenerationMetaSchema.nullable().optional(),
          tagIds: z.array(z.uuid()).optional(),
        },
      },
      ({ characterId, ...updates }) =>
        runMcpTool(() =>
          this.characterService.updateCharacter(
            currentUser.userId,
            characterId,
            updates,
          ),
        ),
    );

    server.registerTool(
      'archive_character',
      {
        title: 'Archivar personaje',
        description:
          'Realiza borrado lógico (status=archived) de un personaje propio sin afectar chats existentes.',
        inputSchema: {
          characterId: z.uuid(),
        },
        annotations: { destructiveHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.characterService.archiveCharacter(
            currentUser.userId,
            params.characterId,
          ),
        ),
    );

    server.registerTool(
      'restore_character',
      {
        title: 'Restaurar personaje',
        description: 'Restaura un personaje propio archivado al estado active.',
        inputSchema: {
          characterId: z.uuid(),
        },
      },
      (params) =>
        runMcpTool(() =>
          this.characterService.restoreCharacter(
            currentUser.userId,
            params.characterId,
          ),
        ),
    );
  }
}
