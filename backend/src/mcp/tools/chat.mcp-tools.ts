import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { CharacterChatTurnService } from '../../character-chat/services/character-chat-turn.service';
import { RoleplayTurnService } from '../../roleplay/services/roleplay-turn.service';
import { ChatBaseService } from '../../shared/services/chat-base.service';
import { runMcpTool } from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

const chatModeSchema = z.enum(['standard_chat', 'roleplay_game']);
const diceBiasModeSchema = z.enum(['fair', 'favorable', 'epic']);
const chatCharacterRoleSchema = z.enum(['game_master', 'primary', 'companion']);

const gameStateAttributeSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  currentValue: z.number().finite(),
  maxValue: z.number().finite().nullable().optional(),
});

const gameStateInventoryItemSchema = z.object({
  name: z.string().min(1),
  quantity: z.number().int().min(0),
  description: z.string().nullable().optional(),
  numericProps: z.record(z.string(), z.number().finite()).optional(),
});

const gameStateNpcNoteSchema = z.object({
  name: z.string().min(1),
  note: z.string(),
});

const initialGameStateSchema = z.object({
  location: z.string().max(160).nullable().optional(),
  currentObjective: z.string().nullable().optional(),
  initialScenario: z.string().nullable().optional(),
  attributes: z.array(gameStateAttributeSchema).optional(),
  inventory: z.array(gameStateInventoryItemSchema).optional(),
  npcNotes: z.array(gameStateNpcNoteSchema).optional(),
  activeStatuses: z.array(z.string()).optional(),
});

@Injectable()
export class ChatMcpTools implements McpToolRegistrar {
  constructor(
    private readonly chatBaseService: ChatBaseService,
    private readonly characterChatTurnService: CharacterChatTurnService,
    private readonly roleplayTurnService: RoleplayTurnService,
  ) {}

  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void {
    this.registerChatQueryAndConfigTools(server, currentUser);
    this.registerChatCreationTools(server, currentUser);
    this.registerChatCharacterTools(server, currentUser);
  }

  private registerChatQueryAndConfigTools(
    server: McpServer,
    currentUser: McpAuthenticatedUser,
  ): void {
    server.registerTool(
      'list_chats',
      {
        title: 'Listar chats',
        description:
          'Lista las conversaciones y partidas de rol del usuario autenticado.',
        inputSchema: {
          mode: chatModeSchema.optional(),
          search: z.string().optional(),
          page: z.number().int().min(1).max(10_000).optional(),
          limit: z.number().int().min(1).max(100).optional(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.chatBaseService.listChats({
            userId: currentUser.userId,
            ...params,
          }),
        ),
    );

    server.registerTool(
      'get_chat',
      {
        title: 'Obtener detalle de chat',
        description:
          'Obtiene los metadatos de un chat propio y sus personajes vinculados en escena.',
        inputSchema: {
          chatId: z.uuid(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.chatBaseService.getChat(currentUser.userId, params.chatId),
        ),
    );

    server.registerTool(
      'update_chat',
      {
        title: 'Configurar chat',
        description:
          'Actualiza título, modelo activo, límite de tokens o modo de dado de un chat propio (no permite cambiar modo ni borrar chats).',
        inputSchema: {
          chatId: z.uuid(),
          title: z.string().max(160).nullable().optional(),
          activeProvider: z.string().min(1).optional(),
          activeModelKey: z.string().min(1).max(80).optional(),
          maxOutputTokens: z.number().int().min(1).optional(),
          diceBiasMode: diceBiasModeSchema.optional(),
        },
      },
      ({ chatId, ...dto }) =>
        runMcpTool(() =>
          this.chatBaseService.updateChat(currentUser.userId, chatId, dto),
        ),
    );

    server.registerTool(
      'list_chat_messages',
      {
        title: 'Leer mensajes del chat',
        description:
          'Lee el historial paginado de mensajes de un chat propio (solo lectura; no envía ni edita turnos).',
        inputSchema: {
          chatId: z.uuid(),
          includeInvalidated: z.boolean().optional(),
          includeFailed: z.boolean().optional(),
          afterSequence: z.number().int().min(1).optional(),
          beforeSequence: z.number().int().min(1).optional(),
          limit: z.number().int().min(1).max(200).optional(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.chatBaseService.listMessages({
            userId: currentUser.userId,
            ...params,
          }),
        ),
    );

    server.registerTool(
      'list_chat_summaries',
      {
        title: 'Listar resúmenes de memoria',
        description:
          'Lista los resúmenes episódicos (MemorySummary) ya existentes en un chat propio (solo lectura, sin consumo IA).',
        inputSchema: {
          chatId: z.uuid(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.chatBaseService.listMemorySummaries(
            currentUser.userId,
            params.chatId,
          ),
        ),
    );

    server.registerTool(
      'get_chat_usage',
      {
        title: 'Consultar consumo del chat',
        description:
          'Obtiene los totales de tokens y costo estimado acumulados en un chat propio.',
        inputSchema: {
          chatId: z.uuid(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.chatBaseService.getChatUsage(currentUser.userId, params.chatId),
        ),
    );
  }

  private registerChatCreationTools(
    server: McpServer,
    currentUser: McpAuthenticatedUser,
  ): void {
    server.registerTool(
      'create_standard_chat',
      {
        title: 'Crear chat convencional',
        description:
          'Crea una nueva conversación en modo standard_chat (no ejecuta turnos de IA).',
        inputSchema: {
          title: z.string().max(160).nullable().optional(),
          characterIds: z.array(z.uuid()).min(1),
          personaId: z.uuid().nullable().optional(),
          activeProvider: z.string().min(1),
          activeModelKey: z.string().min(1).max(80),
          maxOutputTokens: z.number().int().min(1).optional(),
          includeWelcomeMessage: z.boolean().optional(),
        },
      },
      (params) =>
        runMcpTool(() =>
          this.characterChatTurnService.createChat(currentUser.userId, params),
        ),
    );

    server.registerTool(
      'continue_standard_chat',
      {
        title: 'Continuar chat convencional en uno nuevo',
        description:
          'Crea un nuevo chat standard_chat con un resumen inicial provisto manualmente (no invoca modelos de IA).',
        inputSchema: {
          chatId: z.uuid(),
          title: z.string().max(160).nullable().optional(),
          summaryText: z.string().min(1).max(12_000),
        },
      },
      ({ chatId, ...dto }) =>
        runMcpTool(() =>
          this.characterChatTurnService.continueInNewChat(
            currentUser.userId,
            chatId,
            dto,
          ),
        ),
    );

    server.registerTool(
      'create_roleplay_chat',
      {
        title: 'Crear partida de rol',
        description:
          'Crea una nueva partida en modo roleplay_game junto con su GameState inicial (no ejecuta turnos de IA).',
        inputSchema: {
          title: z.string().max(160).nullable().optional(),
          personaId: z.uuid().nullable().optional(),
          participants: z
            .array(
              z.object({
                characterId: z.uuid(),
                roleInChat: chatCharacterRoleSchema.optional(),
                isActiveInScene: z.boolean().optional(),
                localNotes: z.string().nullable().optional(),
              }),
            )
            .min(1),
          activeProvider: z.string().min(1),
          activeModelKey: z.string().min(1).max(80),
          maxOutputTokens: z.number().int().min(1).optional(),
          diceBiasMode: diceBiasModeSchema.optional(),
          includeWelcomeMessage: z.boolean().optional(),
          initialGameState: initialGameStateSchema.optional(),
        },
      },
      (params) =>
        runMcpTool(() =>
          this.roleplayTurnService.createChat(currentUser.userId, params),
        ),
    );

    server.registerTool(
      'continue_roleplay_chat',
      {
        title: 'Continuar partida de rol en una nueva',
        description:
          'Crea una nueva partida roleplay_game clonando el GameState actual y usando un resumen inicial provisto manualmente (sin consumo IA).',
        inputSchema: {
          chatId: z.uuid(),
          title: z.string().max(160).nullable().optional(),
          summaryText: z.string().min(1).max(12_000),
        },
      },
      ({ chatId, ...dto }) =>
        runMcpTool(() =>
          this.roleplayTurnService.continueInNewChat(
            currentUser.userId,
            chatId,
            dto,
          ),
        ),
    );
  }

  private registerChatCharacterTools(
    server: McpServer,
    currentUser: McpAuthenticatedUser,
  ): void {
    server.registerTool(
      'list_chat_characters',
      {
        title: 'Listar personajes de un chat',
        description:
          'Lista los personajes vinculados a un chat propio junto con su rol, estado en escena y notas locales.',
        inputSchema: {
          chatId: z.uuid(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.chatBaseService.listChatCharacters(
            currentUser.userId,
            params.chatId,
          ),
        ),
    );

    server.registerTool(
      'add_chat_character',
      {
        title: 'Vincular personaje a un chat',
        description:
          'Añade un personaje público o propio (activo) a la escena de un chat existente.',
        inputSchema: {
          chatId: z.uuid(),
          characterId: z.uuid(),
          roleInChat: chatCharacterRoleSchema.optional(),
          isActiveInScene: z.boolean().optional(),
          localNotes: z.string().nullable().optional(),
        },
      },
      ({ chatId, ...dto }) =>
        runMcpTool(() =>
          this.chatBaseService.addChatCharacter(
            currentUser.userId,
            chatId,
            dto,
          ),
        ),
    );

    server.registerTool(
      'update_chat_character',
      {
        title: 'Actualizar personaje en escena',
        description:
          'Cambia el rol, si está activo en escena o las notas locales de un personaje vinculado a un chat propio.',
        inputSchema: {
          chatId: z.uuid(),
          chatCharacterId: z.uuid(),
          roleInChat: chatCharacterRoleSchema.optional(),
          isActiveInScene: z.boolean().optional(),
          localNotes: z.string().nullable().optional(),
        },
      },
      ({ chatId, chatCharacterId, ...dto }) =>
        runMcpTool(() =>
          this.chatBaseService.updateChatCharacter(
            currentUser.userId,
            chatId,
            chatCharacterId,
            dto,
          ),
        ),
    );

    server.registerTool(
      'remove_chat_character',
      {
        title: 'Desvincular personaje de un chat',
        description:
          'Desvincula un acompañante de un chat propio respetando las reglas de personaje principal y último activo en escena.',
        inputSchema: {
          chatId: z.uuid(),
          chatCharacterId: z.uuid(),
        },
        annotations: { destructiveHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.chatBaseService.removeChatCharacter(
            currentUser.userId,
            params.chatId,
            params.chatCharacterId,
          ),
        ),
    );
  }
}
