import { PromptBuilderService } from '../../../src/ai/services/prompt-builder.service';

describe('PromptBuilderService', () => {
  const service = new PromptBuilderService();

  it('U-PR-01: assembles layers in deterministic static-to-dynamic order for both standard_chat and roleplay_game', () => {
    const rpgMessages = service.buildMessages({
      mode: 'roleplay_game',
      characters: [
        {
          name: 'Narrador',
          roleInChat: 'game_master',
          personality: 'Describe un mundo sombrío y táctico.',
          localNotes: 'Mantén ritmo ágil.',
          isActiveInScene: true,
        },
      ],
      personaSnapshot: 'Nombre: Kael (él). Explorador.',
      lorebookEntries: [
        { title: 'Sello', content: 'Regla secreta.', priority: 10 },
      ],
      memorySummaries: [
        { summaryText: 'Segundo acto', endSequence: 12 },
        { summaryText: 'Primer acto', endSequence: 6 },
      ],
      gameState: {
        location: 'Bosque de Ceniza',
        currentObjective: 'Abrir la puerta',
        attributes: [{ name: 'Vida', currentValue: 16, maxValue: 20 }],
        inventory: [{ name: 'Daga de hierro', quantity: 1 }],
        activeStatuses: ['Alerta'],
        npcNotes: [{ name: 'Borm', note: 'Tabernero' }],
        diceRoll: null,
      },
      recentMessages: [{ senderRole: 'user', content: 'Exploro la puerta.' }],
      contextWindowTokens: 32_000,
      maxOutputTokens: 600,
    });

    expect(rpgMessages).toHaveLength(6);
    expect(rpgMessages[0].role).toBe('system');
    expect(rpgMessages[0].content).toContain('Maestro de Juego (GM)');
    expect(rpgMessages[1].content).toContain('Identidad del jugador');
    expect(rpgMessages[2].content).toContain('Reglas de mundo relevantes');
    expect(rpgMessages[3].content).toContain('Resumen de eventos anteriores');
    expect(rpgMessages[3].content.indexOf('Primer acto')).toBeLessThan(
      rpgMessages[3].content.indexOf('Segundo acto'),
    );
    expect(rpgMessages[4].content).toContain('Estado actual de la partida');
    expect(rpgMessages[5]).toEqual({
      role: 'user',
      content: 'Exploro la puerta.',
    });

    const standardMessages = service.buildMessages({
      mode: 'standard_chat',
      characters: [
        {
          name: 'Lyra',
          roleInChat: 'primary',
          personality: 'Analítica y serena.',
          isActiveInScene: true,
        },
      ],
      gameState: {
        location: 'No debe incluirse en standard_chat',
        attributes: [],
        inventory: [],
        activeStatuses: [],
        npcNotes: [],
      },
      recentMessages: [{ senderRole: 'user', content: 'Hola' }],
      contextWindowTokens: 8_000,
      maxOutputTokens: 500,
    });

    expect(
      standardMessages.some((m) =>
        m.content.includes('No debe incluirse en standard_chat'),
      ),
    ).toBe(false);
  });

  it('U-PR-02: excludes inactive characters (isActiveInScene=false) and structurally omits Character.introduction', () => {
    const messages = service.buildMessages({
      mode: 'standard_chat',
      characters: [
        {
          name: 'Lyra',
          roleInChat: 'primary',
          personality: 'Serena y protectora.',
          isActiveInScene: true,
        },
        {
          name: 'Dorian',
          roleInChat: 'companion',
          personality: 'Guerrero ausente que no debe gastar tokens.',
          isActiveInScene: false,
        },
      ],
      recentMessages: [{ senderRole: 'user', content: 'Hola Lyra' }],
      contextWindowTokens: 16_000,
      maxOutputTokens: 500,
    });

    const serialized = JSON.stringify(messages);
    expect(serialized).toContain('Lyra');
    expect(serialized).not.toContain('Dorian');
    expect(serialized).not.toContain('Guerrero ausente');
  });

  it('U-PR-03: formats compact GameState attributes, inventory, statuses, NPCs, and interpreted diceRoll', () => {
    const messages = service.buildMessages({
      mode: 'roleplay_game',
      characters: [],
      gameState: {
        location: 'Posada del Roble',
        currentObjective: 'Interrogar a Borm',
        attributes: [
          { name: 'Vida', currentValue: 16, maxValue: 20 },
          { name: 'Ingenio', currentValue: 3, maxValue: null },
        ],
        inventory: [{ name: 'Daga de hierro', quantity: 1 }],
        activeStatuses: ['Fatigado'],
        npcNotes: [{ name: 'Borm', note: 'Oculta una llave' }],
        diceRoll: {
          sides: 20,
          chosenRoll: 15,
          modifier: 3,
          total: 18,
          difficulty: 14,
          outcome: 'success',
          reason: 'Detectar mentira',
        },
      },
      recentMessages: [{ senderRole: 'user', content: 'Observo sus manos.' }],
      contextWindowTokens: 16_000,
      maxOutputTokens: 500,
    });

    const stateSystemMessage = messages[0].content;
    expect(stateSystemMessage).toContain('Vida: 16/20');
    expect(stateSystemMessage).toContain('Ingenio: 3');
    expect(stateSystemMessage).toContain('Daga de hierro x1');
    expect(stateSystemMessage).toContain('Estados activos: Fatigado');
    expect(stateSystemMessage).toContain('Borm (Oculta una llave)');
    expect(stateSystemMessage).toContain('resultado interpretado: success');
    expect(stateSystemMessage).toContain('vs dificultad 14');
  });

  it('U-PR-04: respects 15% lorebook token budget and keeps highest priority entries first', () => {
    // Input budget = Math.max(512, 1000 - 400) = 600 -> 15% = 90 tokens (~360 chars)
    const messages = service.buildMessages({
      mode: 'standard_chat',
      characters: [],
      lorebookEntries: [
        { title: 'Baja', content: 'B'.repeat(280), priority: 1 },
        { title: 'Alta', content: 'A'.repeat(280), priority: 50 },
        { title: 'Media', content: 'M'.repeat(280), priority: 20 },
      ],
      recentMessages: [{ senderRole: 'user', content: 'Turno' }],
      contextWindowTokens: 1_000,
      maxOutputTokens: 400,
    });

    const loreLayer = messages.find((m) =>
      m.content.includes('Reglas de mundo relevantes'),
    );
    expect(loreLayer).toBeDefined();
    expect(loreLayer?.content).toContain('Alta');
    expect(loreLayer?.content).not.toContain('Baja');
  });

  it('U-PR-05: always preserves the latest user message even when it exceeds the remaining budget', () => {
    const hugeLatestMessage = 'U'.repeat(5_000);
    const messages = service.buildMessages({
      mode: 'standard_chat',
      characters: [],
      recentMessages: [
        { senderRole: 'user', content: 'Mensaje antiguo 1' },
        { senderRole: 'assistant', content: 'Respuesta antigua 2' },
        { senderRole: 'user', content: hugeLatestMessage },
      ],
      contextWindowTokens: 600,
      maxOutputTokens: 500,
    });

    expect(messages).toEqual([{ role: 'user', content: hugeLatestMessage }]);
  });

  it('U-PR-06: produces no empty system layers when optional inputs are empty or whitespace', () => {
    const messages = service.buildMessages({
      mode: 'standard_chat',
      characters: [],
      personaSnapshot: '   ',
      lorebookEntries: [],
      memorySummaries: [],
      recentMessages: [],
      contextWindowTokens: 8_000,
      maxOutputTokens: 500,
    });

    expect(messages).toEqual([]);
  });

  it('U-PR-07: prefixes assistant speakerName in multi-character chats and keeps plain content when null', () => {
    const messages = service.buildMessages({
      mode: 'standard_chat',
      characters: [],
      recentMessages: [
        { senderRole: 'assistant', content: 'Bienvenidos.', speakerName: 'Lyra' },
        { senderRole: 'assistant', content: 'Sin etiqueta.', speakerName: null },
        { senderRole: 'user', content: 'Gracias.', speakerName: 'Ignorado' },
      ],
      contextWindowTokens: 8_000,
      maxOutputTokens: 500,
    });

    expect(messages).toEqual([
      { role: 'assistant', content: '[Lyra]: Bienvenidos.' },
      { role: 'assistant', content: 'Sin etiqueta.' },
      { role: 'user', content: 'Gracias.' },
    ]);
  });
});
