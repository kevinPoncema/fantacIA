import { Injectable } from '@nestjs/common';
import type { AiUsageMetrics } from '../../ai/adapters/ai-provider.interface';
import type {
  AiModelCatalogEntry,
  AiProvider,
} from '../../ai/catalogs/ai-provider.types';
import { AiService } from '../../ai/services/ai.service';
import { PromptBuilderService } from '../../ai/services/prompt-builder.service';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { DomainException } from '../../common/exceptions/domain.exception';
import type {
  SseFinishReason,
  SseStreamEvent,
} from '../../common/types/sse-events.types';
import type { Character } from '../../shared/entities/character.entity';
import type { ChatCharacter } from '../../shared/entities/chat-character.entity';
import type { Chat } from '../../shared/entities/chat.entity';
import type {
  MessageDiceRollEvent,
  MessageRpgEvent,
} from '../../shared/entities/domain.types';
import type { Message } from '../../shared/entities/message.entity';
import { MissingApiKeyException } from '../../shared/exceptions/ai-credential.exceptions';
import { CharacterArchivedException } from '../../shared/exceptions/character.exceptions';
import {
  ChatModeMismatchException,
  NoIncompleteMessageException,
  NoRetryableMessageException,
  NotLastUserTurnException,
} from '../../shared/exceptions/chat.exceptions';
import { PersonaNotFoundException } from '../../shared/exceptions/persona.exceptions';
import { AiCredentialRepository } from '../../shared/repositories/ai-credential.repository';
import { ChatCharacterRepository } from '../../shared/repositories/chat-character.repository';
import { LorebookEntryRepository } from '../../shared/repositories/lorebook-entry.repository';
import { MemorySummaryRepository } from '../../shared/repositories/memory-summary.repository';
import { MessageRepository } from '../../shared/repositories/message.repository';
import { PersonaRepository } from '../../shared/repositories/persona.repository';
import { resolveAvatarUrl } from '../../shared/services/avatar-url.helper';
import { CharacterService } from '../../shared/services/character.service';
import { ChatBaseService } from '../../shared/services/chat-base.service';
import { ChatGenerationLockService } from '../../shared/services/chat-generation-lock.service';
import { LorebookMatcherService } from '../../shared/services/lorebook-matcher.service';
import { formatPersonaSnapshot } from '../../shared/services/persona-snapshot.helper';
import type {
  CreateDiceRollDto,
  CreateRoleplayChatDto,
  EditLastRoleplayUserMessageDto,
} from '../dto/roleplay.dto';
import type { GameState } from '../entities/game-state.entity';
import { GameStateRepository } from '../repositories/game-state.repository';
import { DiceService, type SignedDiceRollResult } from './dice.service';
import { GameStateService } from './game-state.service';

const DEFAULT_MAX_OUTPUT_TOKENS = 700;
const LOREBOOK_LOOKBACK_MESSAGES = 6;
const STATE_PATCH_MODEL_KEY = 'nemotron-3-5-lightning';
const STATE_PATCH_MAX_OUTPUT_TOKENS = 350;

export interface PreparedRoleplayTurnContext {
  chat: Chat;
  modelEntry: AiModelCatalogEntry;
  decryptedApiKey: string | undefined;
  streamMode: 'new' | 'continue';
  incompleteMessage: Message | null;
  diceRollEvent: MessageDiceRollEvent | null;
}

interface StreamAccumulationResult {
  generatedText: string;
  finishReason: SseFinishReason;
  usageMetrics: AiUsageMetrics | null;
}

@Injectable()
export class RoleplayTurnService {
  constructor(
    private readonly chatBaseService: ChatBaseService,
    private readonly characterService: CharacterService,
    private readonly gameStateService: GameStateService,
    private readonly diceService: DiceService,
    private readonly gameStateRepository: GameStateRepository,
    private readonly chatCharacterRepository: ChatCharacterRepository,
    private readonly messageRepository: MessageRepository,
    private readonly lorebookEntryRepository: LorebookEntryRepository,
    private readonly memorySummaryRepository: MemorySummaryRepository,
    private readonly personaRepository: PersonaRepository,
    private readonly aiCredentialRepository: AiCredentialRepository,
    private readonly lorebookMatcherService: LorebookMatcherService,
    private readonly generationLockService: ChatGenerationLockService,
    private readonly aesGcmService: AesGcmService,
    private readonly aiService: AiService,
    private readonly promptBuilderService: PromptBuilderService,
  ) {}

  async createChat(userId: string, dto: CreateRoleplayChatDto) {
    const uniqueParticipantIds = [
      ...new Set(dto.participants.map((entry) => entry.characterId)),
    ];
    const charactersById = await this.validateCharactersForNewChat(
      userId,
      uniqueParticipantIds,
    );
    const modelEntry = this.aiService.resolveActiveModel(
      dto.activeProvider,
      dto.activeModelKey,
    );
    const personaContext = await this.resolvePersonaSnapshot(
      userId,
      dto.personaId,
    );

    const participants = dto.participants.map((participant, index) => ({
      characterId: participant.characterId,
      roleInChat:
        participant.roleInChat ??
        (index === 0 ? ('game_master' as const) : ('companion' as const)),
      isActiveInScene: participant.isActiveInScene ?? true,
      localNotes: participant.localNotes?.trim() ?? null,
    }));

    const primaryGmParticipant =
      participants.find((entry) => entry.roleInChat === 'game_master') ??
      participants[0];
    const primaryGmCharacter = charactersById.get(
      primaryGmParticipant.characterId,
    ) as Character;
    const includeWelcomeMessage = dto.includeWelcomeMessage ?? true;

    const bundle = await this.gameStateRepository.createRoleplayChatBundle({
      userId,
      personaId: personaContext.personaId,
      personaSnapshot: personaContext.personaSnapshot,
      title: dto.title?.trim() ?? null,
      activeProvider: dto.activeProvider as AiProvider,
      activeModelKey: modelEntry.modelKey,
      maxOutputTokens: dto.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      diceBiasMode: dto.diceBiasMode ?? 'fair',
      participants,
      welcomeMessageContent: includeWelcomeMessage
        ? primaryGmCharacter.welcomeMessage
        : null,
      initialGameState: {
        location: dto.initialGameState?.location ?? null,
        currentObjective: dto.initialGameState?.currentObjective ?? null,
        attributes: dto.initialGameState?.attributes ?? [],
        inventory: dto.initialGameState?.inventory ?? [],
        npcNotes: dto.initialGameState?.npcNotes ?? [],
        activeStatuses: dto.initialGameState?.activeStatuses ?? [],
      },
    });

    return {
      ...this.mapCreatedChat(bundle.chat, bundle.chatCharacters),
      gameState: this.gameStateService.toGameStateView(bundle.gameState),
      initialMessages: bundle.initialMessages.map((message) => ({
        id: message.id,
        chatId: message.chatId,
        chatCharacterId: message.chatCharacterId,
        sequence: message.sequence,
        senderRole: message.senderRole,
        content: message.content,
        status: message.status,
        providerModelId: message.providerModelId,
        promptTokens: message.promptTokens,
        completionTokens: message.completionTokens,
        estimatedCostUsd: message.estimatedCostUsd,
        rpgEvent: message.rpgEvent,
        isSummarized: message.isSummarized,
        createdAt: message.createdAt.toISOString(),
      })),
    };
  }

  async rollDice(
    userId: string,
    chatId: string,
    dto: CreateDiceRollDto,
  ): Promise<SignedDiceRollResult> {
    const chat = await this.chatBaseService.getOwnedChat(userId, chatId);
    this.assertRoleplayMode(chat);
    const gameState = await this.gameStateService.getExistingGameState(chatId);

    const modifier = this.resolveAttributeModifier(gameState, dto.attributeKey);
    return this.diceService.rollDice({
      chatId,
      userId,
      sides: dto.sides ?? 20,
      modifier,
      difficulty: dto.difficulty ?? null,
      biasMode: chat.diceBiasMode,
      reason: dto.reason?.trim() ?? null,
    });
  }

  async prepareNewTurn(
    userId: string,
    chatId: string,
    content: string,
    rollToken?: string | null,
  ): Promise<PreparedRoleplayTurnContext> {
    const context = await this.validateAndLockRoleplayChat(userId, chatId);

    try {
      const diceRollEvent = rollToken
        ? this.diceService.verifyRollToken(rollToken, chatId, userId)
        : null;

      await this.messageRepository.insertNextMessage({
        chatId,
        senderRole: 'user',
        content: content.trim(),
        status: 'valid',
        rpgEvent: diceRollEvent ? { diceRoll: diceRollEvent } : null,
      });

      return {
        ...context,
        streamMode: 'new',
        incompleteMessage: null,
        diceRollEvent,
      };
    } catch (caughtError: unknown) {
      this.generationLockService.releaseLock(chatId);
      throw caughtError;
    }
  }

  async prepareRetryTurn(
    userId: string,
    chatId: string,
    rollToken?: string | null,
  ): Promise<PreparedRoleplayTurnContext> {
    const context = await this.validateAndLockRoleplayChat(userId, chatId);

    try {
      const latestMessage =
        await this.messageRepository.findLatestNonInvalidatedMessage(chatId);
      if (!latestMessage || latestMessage.senderRole !== 'user') {
        throw new NoRetryableMessageException();
      }

      const diceRollEvent = rollToken
        ? this.diceService.verifyRollToken(rollToken, chatId, userId)
        : (latestMessage.rpgEvent?.diceRoll ?? null);

      return {
        ...context,
        streamMode: 'new',
        incompleteMessage: null,
        diceRollEvent,
      };
    } catch (caughtError: unknown) {
      this.generationLockService.releaseLock(chatId);
      throw caughtError;
    }
  }

  async prepareRegenerateTurn(
    userId: string,
    chatId: string,
  ): Promise<PreparedRoleplayTurnContext> {
    const context = await this.validateAndLockRoleplayChat(userId, chatId);

    try {
      const lastUserMessage =
        await this.messageRepository.findLatestValidUserMessage(chatId);
      if (!lastUserMessage) {
        throw new NotLastUserTurnException();
      }

      const trailingAssistantMessages = (
        await this.messageRepository.findNonInvalidatedFromSequence(
          chatId,
          lastUserMessage.sequence + 1,
        )
      ).filter((message) => message.senderRole === 'assistant');

      if (trailingAssistantMessages.length === 0) {
        throw new NotLastUserTurnException();
      }

      await this.messageRepository.invalidateMessagesByIds(
        trailingAssistantMessages.map((message) => message.id),
      );
      await this.gameStateService.restorePreviousSnapshot(chatId);

      return {
        ...context,
        streamMode: 'new',
        incompleteMessage: null,
        diceRollEvent: lastUserMessage.rpgEvent?.diceRoll ?? null,
      };
    } catch (caughtError: unknown) {
      this.generationLockService.releaseLock(chatId);
      throw caughtError;
    }
  }

  async prepareContinueTurn(
    userId: string,
    chatId: string,
  ): Promise<PreparedRoleplayTurnContext> {
    const context = await this.validateAndLockRoleplayChat(userId, chatId);

    try {
      const latestMessage =
        await this.messageRepository.findLatestNonInvalidatedMessage(chatId);
      const isContinuable =
        latestMessage !== null &&
        latestMessage.senderRole === 'assistant' &&
        latestMessage.status === 'incomplete';

      if (!isContinuable) {
        throw new NoIncompleteMessageException();
      }

      return {
        ...context,
        streamMode: 'continue',
        incompleteMessage: latestMessage,
        diceRollEvent: null,
      };
    } catch (caughtError: unknown) {
      this.generationLockService.releaseLock(chatId);
      throw caughtError;
    }
  }

  async executePreparedTurn(
    preparedContext: PreparedRoleplayTurnContext,
    sendEvent: (streamEvent: SseStreamEvent) => void,
    abortSignal: AbortSignal,
  ): Promise<void> {
    const chatId = preparedContext.chat.id;

    try {
      sendEvent({ event: 'status', payload: { stage: 'building_context' } });
      const currentGameState =
        await this.gameStateService.getExistingGameState(chatId);
      const promptBuildResult = await this.buildGameMasterPrompt(
        preparedContext,
        currentGameState,
      );

      sendEvent({ event: 'status', payload: { stage: 'awaiting_model' } });
      const streamOutcome = await this.streamNarration(
        preparedContext,
        promptBuildResult.messages,
        sendEvent,
        abortSignal,
      );

      const rpgEvent = await this.extractAndApplyStatePatchIfNeeded(
        preparedContext,
        currentGameState,
        streamOutcome,
        sendEvent,
      );

      await this.persistAndEmitOutcome(
        preparedContext,
        promptBuildResult.gmChatCharacterId,
        streamOutcome,
        rpgEvent,
        sendEvent,
      );
    } catch (caughtError: unknown) {
      await this.persistFailureAndEmitError(
        preparedContext,
        caughtError,
        sendEvent,
      );
    } finally {
      this.generationLockService.releaseLock(chatId);
    }
  }

  async editLastUserTurn(
    userId: string,
    chatId: string,
    dto: EditLastRoleplayUserMessageDto,
  ) {
    const chat = await this.chatBaseService.getOwnedChat(userId, chatId);
    this.assertRoleplayMode(chat);
    this.generationLockService.acquireLock(chatId);

    try {
      const lastUserMessage =
        await this.messageRepository.findLatestValidUserMessage(chatId);
      if (!lastUserMessage) {
        throw new NotLastUserTurnException();
      }

      const displacedMessages =
        await this.messageRepository.findNonInvalidatedFromSequence(
          chatId,
          lastUserMessage.sequence,
        );
      const displacedIds = displacedMessages.map((message) => message.id);

      const replacedMessage =
        await this.messageRepository.invalidateAndReplaceLastUserTurn(
          chatId,
          displacedIds,
          dto.content.trim(),
        );
      const restoredGameState =
        await this.gameStateService.restorePreviousSnapshot(chatId);

      return {
        invalidatedMessageIds: displacedIds,
        userMessage: {
          id: replacedMessage.id,
          sequence: replacedMessage.sequence,
          senderRole: replacedMessage.senderRole,
          content: replacedMessage.content,
          status: replacedMessage.status,
          createdAt: replacedMessage.createdAt.toISOString(),
        },
        restoredGameState: this.gameStateService.toGameStateView(restoredGameState),
        requiresResponseRetry: true,
      };
    } finally {
      this.generationLockService.releaseLock(chatId);
    }
  }

  private async validateCharactersForNewChat(
    userId: string,
    characterIds: string[],
  ): Promise<Map<string, Character>> {
    const charactersById = new Map<string, Character>();
    for (const characterId of characterIds) {
      const character = await this.characterService.getReadableCharacter(
        userId,
        characterId,
      );
      if (character.status === 'archived') {
        throw new CharacterArchivedException();
      }
      charactersById.set(character.id, character);
    }
    return charactersById;
  }

  private async resolvePersonaSnapshot(
    userId: string,
    personaId: string | null | undefined,
  ): Promise<{ personaId: string | null; personaSnapshot: string | null }> {
    if (!personaId) {
      return { personaId: null, personaSnapshot: null };
    }
    const persona = await this.personaRepository.findOwnedById(
      personaId,
      userId,
    );
    if (!persona) {
      throw new PersonaNotFoundException();
    }
    return {
      personaId: persona.id,
      personaSnapshot: formatPersonaSnapshot(persona),
    };
  }

  private async validateAndLockRoleplayChat(
    userId: string,
    chatId: string,
  ): Promise<{
    chat: Chat;
    modelEntry: AiModelCatalogEntry;
    decryptedApiKey: string | undefined;
  }> {
    const chat = await this.chatBaseService.getOwnedChat(userId, chatId);
    this.assertRoleplayMode(chat);

    const modelEntry = this.aiService.resolveActiveModel(
      chat.activeProvider,
      chat.activeModelKey,
    );
    const decryptedApiKey = await this.resolveDecryptedApiKey(
      userId,
      chat.activeProvider,
      modelEntry.requiresApiKey,
    );

    this.generationLockService.acquireLock(chatId);
    return { chat, modelEntry, decryptedApiKey };
  }

  private assertRoleplayMode(chat: Chat): void {
    if (chat.mode !== 'roleplay_game') {
      throw new ChatModeMismatchException();
    }
  }

  private async resolveDecryptedApiKey(
    userId: string,
    provider: AiProvider,
    requiresApiKey: boolean,
  ): Promise<string | undefined> {
    if (!requiresApiKey) {
      return undefined;
    }
    const credential =
      await this.aiCredentialRepository.findByUserAndProviderWithSecret(
        userId,
        provider,
      );
    if (!credential || !credential.isActive || !credential.encryptedApiKey) {
      throw new MissingApiKeyException();
    }
    return this.aesGcmService.decryptSecret(credential.encryptedApiKey);
  }

  private resolveAttributeModifier(
    gameState: GameState,
    attributeKey: string | null | undefined,
  ): number {
    if (!attributeKey) {
      return 0;
    }
    const matchedAttribute = gameState.attributes.find(
      (attribute) => attribute.key === attributeKey,
    );
    return matchedAttribute ? matchedAttribute.currentValue : 0;
  }

  private async buildGameMasterPrompt(
    preparedContext: PreparedRoleplayTurnContext,
    currentGameState: GameState,
  ) {
    const chatId = preparedContext.chat.id;
    const [chatCharacters, memorySummaries, contextMessages] =
      await Promise.all([
        this.chatCharacterRepository.findByChatIdWithCharacter(chatId),
        this.memorySummaryRepository.findByChatId(chatId),
        this.messageRepository.findContextMessages(chatId),
      ]);

    const activeLinks = chatCharacters.filter((link) => link.isActiveInScene);
    const candidateLorebookEntries =
      await this.lorebookEntryRepository.findEnabledByCharacterIds(
        activeLinks.map((link) => link.characterId),
      );
    const recentTexts = contextMessages
      .slice(-LOREBOOK_LOOKBACK_MESSAGES)
      .map((message) => message.content);
    const matchedLorebookEntries =
      this.lorebookMatcherService.matchRelevantEntries(
        candidateLorebookEntries,
        recentTexts,
      );

    const promptMessages = this.promptBuilderService.buildMessages({
      mode: 'roleplay_game',
      characters: chatCharacters.map((link) => ({
        name: link.character.name,
        roleInChat: link.roleInChat,
        personality: link.character.personality,
        localNotes: link.localNotes,
        isActiveInScene: link.isActiveInScene,
      })),
      personaSnapshot: preparedContext.chat.personaSnapshot,
      lorebookEntries: matchedLorebookEntries.map((entry) => ({
        title: entry.title,
        content: entry.content,
        priority: entry.priority,
      })),
      memorySummaries: memorySummaries.map((summary) => ({
        summaryText: summary.summaryText,
        endSequence: summary.endSequence,
      })),
      gameState: {
        location: currentGameState.location,
        currentObjective: currentGameState.currentObjective,
        attributes: currentGameState.attributes.map((attribute) => ({
          name: attribute.name,
          currentValue: attribute.currentValue,
          maxValue: attribute.maxValue,
        })),
        inventory: currentGameState.inventory.map((inventoryItem) => ({
          name: inventoryItem.name,
          quantity: inventoryItem.quantity,
        })),
        activeStatuses: currentGameState.activeStatuses,
        npcNotes: currentGameState.npcNotes,
        diceRoll: preparedContext.diceRollEvent
          ? {
              sides: preparedContext.diceRollEvent.sides,
              chosenRoll: preparedContext.diceRollEvent.chosenRoll,
              modifier: preparedContext.diceRollEvent.modifier,
              total: preparedContext.diceRollEvent.total,
              difficulty: preparedContext.diceRollEvent.difficulty,
              outcome: preparedContext.diceRollEvent.outcome,
              reason: preparedContext.diceRollEvent.reason,
            }
          : null,
      },
      recentMessages: contextMessages.map((message) => ({
        senderRole: message.senderRole,
        content: message.content,
      })),
      contextWindowTokens: preparedContext.modelEntry.contextWindowTokens,
      maxOutputTokens: preparedContext.chat.maxOutputTokens,
    });

    if (preparedContext.streamMode === 'continue') {
      promptMessages.push({
        role: 'system',
        content:
          'Continúa exactamente desde donde se cortó la narración anterior del Maestro de Juego, sin repetir texto.',
      });
    }

    const gmSpeaker =
      activeLinks.find((link) => link.roleInChat === 'game_master') ??
      activeLinks[0] ??
      null;

    return {
      messages: promptMessages,
      gmChatCharacterId: gmSpeaker ? gmSpeaker.id : null,
    };
  }

  private async streamNarration(
    preparedContext: PreparedRoleplayTurnContext,
    messages: ReturnType<PromptBuilderService['buildMessages']>,
    sendEvent: (streamEvent: SseStreamEvent) => void,
    abortSignal: AbortSignal,
  ): Promise<StreamAccumulationResult> {
    let generatedText = '';
    let finishReason: SseFinishReason = 'stop';
    let usageMetrics: AiUsageMetrics | null = null;

    for await (const streamChunk of this.aiService.streamChat({
      provider: preparedContext.chat.activeProvider,
      providerModelId: preparedContext.modelEntry.providerModelId,
      messages,
      maxOutputTokens: preparedContext.chat.maxOutputTokens,
      decryptedApiKey: preparedContext.decryptedApiKey,
      abortSignal,
    })) {
      if (streamChunk.type === 'token') {
        generatedText += streamChunk.content;
        sendEvent({ event: 'token', payload: { content: streamChunk.content } });
      }
      if (streamChunk.type === 'usage') {
        usageMetrics = streamChunk.usage;
        sendEvent({ event: 'usage', payload: streamChunk.usage });
      }
      if (streamChunk.type === 'done') {
        finishReason = streamChunk.finishReason;
      }
    }

    return { generatedText, finishReason, usageMetrics };
  }

  private async extractAndApplyStatePatchIfNeeded(
    preparedContext: PreparedRoleplayTurnContext,
    currentGameState: GameState,
    streamOutcome: StreamAccumulationResult,
    sendEvent: (streamEvent: SseStreamEvent) => void,
  ): Promise<MessageRpgEvent | null> {
    const shouldSkipPatch =
      preparedContext.streamMode !== 'new' ||
      streamOutcome.finishReason === 'aborted' ||
      streamOutcome.generatedText.trim().length === 0;

    if (shouldSkipPatch) {
      return null;
    }

    sendEvent({ event: 'status', payload: { stage: 'updating_game_state' } });
    const patchModelEntry = this.resolveStatePatchModel(preparedContext);

    let rawPatchJson = '{}';
    try {
      const patchCompletion = await this.aiService.completeText({
        provider: preparedContext.chat.activeProvider,
        providerModelId: patchModelEntry.providerModelId,
        decryptedApiKey: preparedContext.decryptedApiKey,
        maxOutputTokens: STATE_PATCH_MAX_OUTPUT_TOKENS,
        responseFormatJson: patchModelEntry.supportsStructuredJson,
        messages: [
          {
            role: 'system',
            content:
              'Extrae únicamente cambios mecánicos ocurridos en la narración en JSON estricto con claves opcionales: location, currentObjective, attributeDeltas ([{key, delta}]), inventoryAdded ([{name, quantity, description?}]), inventoryRemoved ([{name, quantity}]), statusesAdded (string[]), statusesRemoved (string[]), npcNotesUpserted ([{name, note}]). Si no hay cambios, responde {}.',
          },
          {
            role: 'user',
            content: `Estado previo: ${JSON.stringify({
              location: currentGameState.location,
              currentObjective: currentGameState.currentObjective,
              attributes: currentGameState.attributes.map((attribute) => ({
                key: attribute.key,
                name: attribute.name,
                currentValue: attribute.currentValue,
                maxValue: attribute.maxValue,
              })),
              inventory: currentGameState.inventory.map((inventoryItem) => ({
                name: inventoryItem.name,
                quantity: inventoryItem.quantity,
              })),
              activeStatuses: currentGameState.activeStatuses,
            })}\n\nNarración del turno:\n${streamOutcome.generatedText}`,
          },
        ],
      });
      rawPatchJson = patchCompletion.content;
    } catch {
      // Preservar narración entregada si la fase 2 JSON falla.
      rawPatchJson = '{}';
    }

    const { updatedState, stateChanges } =
      await this.gameStateService.applyAiPatchWithSnapshot(
        preparedContext.chat.id,
        currentGameState,
        rawPatchJson,
      );

    const rpgEvent: MessageRpgEvent = {
      ...(preparedContext.diceRollEvent
        ? { diceRoll: preparedContext.diceRollEvent }
        : {}),
      stateChanges,
    };

    sendEvent({
      event: 'game_state_updated',
      payload: {
        gameState: this.gameStateService.toGameStateView(
          updatedState,
        ) as unknown as Record<string, unknown>,
        rpgEvent: rpgEvent as unknown as Record<string, unknown>,
      },
    });

    return rpgEvent;
  }

  private resolveStatePatchModel(
    preparedContext: PreparedRoleplayTurnContext,
  ): AiModelCatalogEntry {
    if (preparedContext.chat.activeProvider === 'openrouter') {
      return this.aiService.resolveActiveModel(
        'openrouter',
        STATE_PATCH_MODEL_KEY,
      );
    }
    return preparedContext.modelEntry;
  }

  private async persistAndEmitOutcome(
    preparedContext: PreparedRoleplayTurnContext,
    gmChatCharacterId: string | null,
    streamOutcome: StreamAccumulationResult,
    rpgEvent: MessageRpgEvent | null,
    sendEvent: (streamEvent: SseStreamEvent) => void,
  ): Promise<void> {
    const resolvedStatus: 'valid' | 'incomplete' =
      streamOutcome.finishReason === 'stop' ? 'valid' : 'incomplete';

    if (
      preparedContext.streamMode === 'continue' &&
      preparedContext.incompleteMessage
    ) {
      const updatedMessage = await this.messageRepository.appendContinuedMessage(
        preparedContext.incompleteMessage,
        {
          appendedContent: streamOutcome.generatedText,
          status:
            streamOutcome.generatedText.length === 0
              ? 'incomplete'
              : resolvedStatus,
          providerModelId:
            streamOutcome.usageMetrics?.providerModelId ??
            preparedContext.modelEntry.providerModelId,
          promptTokens: streamOutcome.usageMetrics?.promptTokens ?? null,
          completionTokens: streamOutcome.usageMetrics?.completionTokens ?? null,
          estimatedCostUsd: streamOutcome.usageMetrics?.estimatedCostUsd ?? null,
        },
      );

      sendEvent({
        event: 'done',
        payload: {
          messageId: updatedMessage.id,
          status: updatedMessage.status as 'valid' | 'incomplete',
          chatCharacterId: updatedMessage.chatCharacterId,
          finishReason: streamOutcome.finishReason,
        },
      });
      return;
    }

    if (
      streamOutcome.finishReason === 'aborted' &&
      streamOutcome.generatedText.length === 0
    ) {
      sendEvent({
        event: 'done',
        payload: {
          messageId: '',
          status: 'incomplete',
          chatCharacterId: gmChatCharacterId,
          finishReason: 'aborted',
        },
      });
      return;
    }

    const savedMessage = await this.messageRepository.insertNextMessage({
      chatId: preparedContext.chat.id,
      chatCharacterId: gmChatCharacterId,
      senderRole: 'assistant',
      content: streamOutcome.generatedText,
      status: resolvedStatus,
      providerModelId:
        streamOutcome.usageMetrics?.providerModelId ??
        preparedContext.modelEntry.providerModelId,
      promptTokens: streamOutcome.usageMetrics?.promptTokens ?? null,
      completionTokens: streamOutcome.usageMetrics?.completionTokens ?? null,
      estimatedCostUsd: streamOutcome.usageMetrics?.estimatedCostUsd ?? null,
      rpgEvent,
    });

    sendEvent({
      event: 'done',
      payload: {
        messageId: savedMessage.id,
        status: resolvedStatus,
        chatCharacterId: savedMessage.chatCharacterId,
        finishReason: streamOutcome.finishReason,
      },
    });
  }

  private async persistFailureAndEmitError(
    preparedContext: PreparedRoleplayTurnContext,
    caughtError: unknown,
    sendEvent: (streamEvent: SseStreamEvent) => void,
  ): Promise<void> {
    const errorCode =
      caughtError instanceof DomainException
        ? caughtError.code
        : 'provider_error';
    const userMessage =
      caughtError instanceof DomainException
        ? caughtError.userMessage
        : 'El proveedor de IA devolvió un error inesperado.';
    const retryable =
      caughtError instanceof DomainException ? caughtError.retryable : true;

    let failedMessageId: string | undefined;
    if (preparedContext.streamMode === 'new') {
      const failedMessage = await this.messageRepository.insertNextMessage({
        chatId: preparedContext.chat.id,
        senderRole: 'assistant',
        content: '',
        status: 'failed',
        providerModelId: preparedContext.modelEntry.providerModelId,
      });
      failedMessageId = failedMessage.id;
    }

    sendEvent({
      event: 'error',
      payload: {
        code: errorCode,
        retryable,
        message: userMessage,
        ...(failedMessageId ? { failedMessageId } : {}),
      },
    });
  }

  private mapCreatedChat(chat: Chat, linkedCharacters: ChatCharacter[]) {
    return {
      id: chat.id,
      userId: chat.userId,
      personaId: chat.personaId,
      personaSnapshot: chat.personaSnapshot,
      title: chat.title,
      mode: chat.mode,
      activeProvider: chat.activeProvider,
      activeModelKey: chat.activeModelKey,
      maxOutputTokens: chat.maxOutputTokens,
      diceBiasMode: chat.diceBiasMode,
      lastActivityAt: chat.lastActivityAt.toISOString(),
      createdAt: chat.createdAt.toISOString(),
      updatedAt: chat.updatedAt.toISOString(),
      characters: linkedCharacters.map((link) => ({
        id: link.id,
        characterId: link.characterId,
        name: link.character.name,
        avatarUrl: resolveAvatarUrl(
          link.character.avatarSource,
          link.character.avatarReference,
        ),
        status: link.character.status,
        roleInChat: link.roleInChat,
        isActiveInScene: link.isActiveInScene,
        localNotes: link.localNotes,
      })),
    };
  }
}
