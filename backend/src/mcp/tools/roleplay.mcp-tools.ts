import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { GameStateService } from '../../roleplay/services/game-state.service';
import { RoleplayTurnService } from '../../roleplay/services/roleplay-turn.service';
import { runMcpTool } from '../services/mcp-tool-execution.helper';
import type {
  McpAuthenticatedUser,
  McpToolRegistrar,
} from './mcp-tool-registrar.interface';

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

@Injectable()
export class RoleplayMcpTools implements McpToolRegistrar {
  constructor(
    private readonly gameStateService: GameStateService,
    private readonly roleplayTurnService: RoleplayTurnService,
  ) {}

  registerTools(server: McpServer, currentUser: McpAuthenticatedUser): void {
    server.registerTool(
      'get_game_state',
      {
        title: 'Obtener estado de partida RPG',
        description:
          'Lee la ficha viva GameState (ubicación, objetivo, atributos, inventario, NPCs y estados) de una partida propia.',
        inputSchema: {
          chatId: z.uuid(),
        },
        annotations: { readOnlyHint: true },
      },
      (params) =>
        runMcpTool(() =>
          this.gameStateService.getGameState(currentUser.userId, params.chatId),
        ),
    );

    server.registerTool(
      'update_game_state',
      {
        title: 'Actualizar estado de partida RPG',
        description:
          'Modifica manualmente la ficha GameState de una partida roleplay_game propia (sin consumo IA).',
        inputSchema: {
          chatId: z.uuid(),
          location: z.string().max(160).nullable().optional(),
          currentObjective: z.string().nullable().optional(),
          initialScenario: z.string().nullable().optional(),
          attributes: z.array(gameStateAttributeSchema).optional(),
          inventory: z.array(gameStateInventoryItemSchema).optional(),
          npcNotes: z.array(gameStateNpcNoteSchema).optional(),
          activeStatuses: z.array(z.string()).optional(),
        },
      },
      ({ chatId, ...dto }) =>
        runMcpTool(() =>
          this.gameStateService.updateGameStateManually(
            currentUser.userId,
            chatId,
            dto,
          ),
        ),
    );

    server.registerTool(
      'roll_dice',
      {
        title: 'Tirar dado de rol en servidor',
        description:
          'Ejecuta una tirada de dado con azar real en el servidor aplicando el modificador del atributo y el sesgo configurado en la partida (sin consumo IA).',
        inputSchema: {
          chatId: z.uuid(),
          sides: z.number().int().min(2).max(100).optional(),
          attributeKey: z.string().min(1).nullable().optional(),
          difficulty: z.number().int().min(1).nullable().optional(),
          reason: z.string().max(200).nullable().optional(),
        },
      },
      ({ chatId, ...dto }) =>
        runMcpTool(() =>
          this.roleplayTurnService.rollDice(currentUser.userId, chatId, dto),
        ),
    );
  }
}
