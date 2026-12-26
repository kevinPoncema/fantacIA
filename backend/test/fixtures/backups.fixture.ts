export function buildCharacterBackupEnvelope(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    exportType: 'character',
    exportedAt: '2026-12-26T20:40:00.000Z',
    data: {
      tags: [{ id: 'old-tag-1', name: 'Fantasía', slug: 'fantasia' }],
      character: {
        id: 'old-char-1',
        name: 'Lyra de Ceniza',
        introduction: 'Guardiana de la biblioteca.',
        personality: 'Serena y analítica.',
        welcomeMessage: 'Bienvenido al archivo.',
        suggestedMode: 'standard_chat',
        visibility: 'private',
        allowDerivatives: false,
        status: 'active',
        avatarSource: 'external_url',
        avatarReference: 'https://cdn.ejemplo.com/lyra.png',
        imageGenerationMeta: null,
        tagIds: ['old-tag-1'],
      },
      lorebookEntries: [
        {
          id: 'old-lore-1',
          characterId: 'old-char-1',
          title: 'El Sello',
          content: 'Solo se abre con el juramento.',
          keywords: ['sello'],
          priority: 10,
          isEnabled: true,
        },
      ],
    },
    ...overrides,
  };
}

export function buildFullBackupEnvelope(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schemaVersion: '1.0',
    exportType: 'full_backup',
    exportedAt: '2026-12-26T20:40:00.000Z',
    includesInvalidatedMessages: false,
    data: {
      personas: [
        {
          id: 'old-persona-1',
          name: 'Kael',
          pronouns: 'él',
          description: 'Explorador taciturno.',
        },
      ],
      tags: [{ id: 'old-tag-1', name: 'Fantasía', slug: 'fantasia' }],
      characters: [
        {
          id: 'old-char-1',
          name: 'Lyra',
          introduction: 'Intro',
          personality: 'Personalidad',
          welcomeMessage: 'Hola',
          suggestedMode: 'roleplay_game',
          visibility: 'private',
          allowDerivatives: false,
          status: 'active',
          avatarSource: 'external_url',
          avatarReference: 'https://cdn.ejemplo.com/lyra.png',
          imageGenerationMeta: null,
          tagIds: ['old-tag-1'],
        },
      ],
      lorebookEntries: [
        {
          id: 'old-lore-1',
          characterId: 'old-char-1',
          title: 'Regla',
          content: 'Contenido',
          keywords: ['regla'],
          priority: 10,
          isEnabled: true,
        },
      ],
      chats: [
        {
          id: 'old-chat-1',
          personaId: 'old-persona-1',
          personaSnapshot: 'Nombre: Kael (él). Explorador taciturno.',
          title: 'Campaña',
          mode: 'roleplay_game',
          activeProvider: 'openrouter',
          activeModelKey: 'mimo-v2-6-flash',
          maxOutputTokens: 700,
          diceBiasMode: 'favorable',
        },
      ],
      chatCharacters: [
        {
          id: 'old-cc-1',
          chatId: 'old-chat-1',
          characterId: 'old-char-1',
          roleInChat: 'game_master',
          isActiveInScene: true,
          localNotes: null,
        },
      ],
      gameStates: [
        {
          chatId: 'old-chat-1',
          location: 'Bosque',
          currentObjective: 'Explorar',
          attributes: [],
          inventory: [],
          npcNotes: [],
          activeStatuses: [],
        },
      ],
      memorySummaries: [
        {
          id: 'old-sum-1',
          chatId: 'old-chat-1',
          summaryText: 'Resumen inicial',
          startSequence: 1,
          endSequence: 2,
          tokenCount: 8,
        },
      ],
      messages: [
        {
          id: 'old-msg-1',
          chatId: 'old-chat-1',
          chatCharacterId: 'old-cc-1',
          sequence: 1,
          senderRole: 'assistant',
          content: 'Bienvenida',
          status: 'valid',
          providerModelId: null,
          promptTokens: null,
          completionTokens: null,
          estimatedCostUsd: null,
          rpgEvent: null,
          isSummarized: false,
        },
      ],
    },
    ...overrides,
  };
}
