import type { GameState } from '../../src/roleplay/entities/game-state.entity';
import { TEST_CHAT_ID } from './chats.fixture';

export function buildGameStateEntity(
  overrides: Partial<GameState> = {},
): GameState {
  return {
    chatId: TEST_CHAT_ID,
    location: 'Bosque de Ceniza',
    currentObjective: 'Encontrar la llave del santuario',
    attributes: [
      {
        key: 'health',
        name: 'Vida',
        description: 'Vitalidad física del jugador.',
        currentValue: 16,
        maxValue: 20,
      },
      {
        key: 'wits',
        name: 'Ingenio',
        description: 'Capacidad para percibir engaños.',
        currentValue: 3,
        maxValue: null,
      },
    ],
    inventory: [
      {
        name: 'Daga de hierro',
        quantity: 1,
        description: 'Hoja ligera para defensa rápida.',
        numericProps: { damage: 4, weight: 1 },
      },
    ],
    npcNotes: [
      {
        name: 'Borm',
        note: 'Tabernero desconfiado; debe un favor al grupo.',
      },
    ],
    activeStatuses: ['Alerta'],
    previousTurnSnapshot: {
      location: 'Posada del Roble',
      currentObjective: 'Hablar con el tabernero',
      attributes: [
        {
          key: 'health',
          name: 'Vida',
          description: 'Vitalidad física del jugador.',
          currentValue: 20,
          maxValue: 20,
        },
        {
          key: 'wits',
          name: 'Ingenio',
          description: 'Capacidad para percibir engaños.',
          currentValue: 3,
          maxValue: null,
        },
      ],
      inventory: [
        {
          name: 'Daga de hierro',
          quantity: 1,
          description: 'Hoja ligera para defensa rápida.',
        },
      ],
      npcNotes: [],
      activeStatuses: [],
      turnUserMessageSequence: 2,
      capturedAt: '2026-12-26T20:00:00.000Z',
    },
    updatedAt: new Date('2026-12-26T20:30:00.000Z'),
    ...overrides,
  } as GameState;
}
