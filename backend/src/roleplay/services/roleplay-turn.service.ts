import { Injectable, Logger } from '@nestjs/common';
import type {
  AiModelCatalogEntry,
  AiProvider,
} from '../../ai/catalogs/ai-provider.types';
import { AiService } from '../../ai/services/ai.service';
import { PromptBuilderService } from '../../ai/services/prompt-builder.service';
import type {
  OpenSseStreamCallback,
  SseStreamSession,
} from '../../common/types/sse-writer.helper';
import type { Character } from '../../shared/entities/character.entity';
import type { Chat } from '../../shared/entities/chat.entity';
import type { MessageDiceRollEvent } from '../../shared/entities/domain.types';
import type { Message } from '../../shared/entities/message.entity';
import { CharacterAlreadyInChatException } from '../../shared/exceptions/chat-character.exceptions';
import {
  ChatModeMismatchException,
  NoIncompleteMessageException,
  NoRetryableMessageException,
  NotLastUserTurnException,
} from '../../shared/exceptions/chat.exceptions';
import { ChatCharacterRepository } from '../../shared/repositories/chat-character.repository';
import { MessageRepository } from '../../shared/repositories/message.repository';
import { AiCredentialResolverService } from '../../shared/services/ai-credential-resolver.service';
import { ChatBaseService } from '../../shared/services/chat-base.service';
import { ChatGenerationLockService } from '../../shared/services/chat-generation-lock.service';
import { MemoryCompactionService } from '../../shared/services/memory-compaction.service';
import {
  type LoadedSharedTurnContext,
  TurnStreamSupportService,
} from '../../shared/services/turn-stream-support.service';
import type { ContinueInNewChatDto } from '../../shared/dto/chat.dto';
import type {
  CreateDiceRollDto,
  CreateRoleplayChatDto,
  EditLastRoleplayUserMessageDto,
} from '../dto/roleplay.dto';
import type { GameState } from '../entities/game-state.entity';
import { GameStateNotFoundException } from '../exceptions/game-state.exceptions';
import { GameStateRepository } from '../repositories/game-state.repository';
import { DiceService, type SignedDiceRollResult } from './dice.service';
import { GameStateService } from './game-state.service';
import { RoleplayStatePatchService } from './roleplay-state-patch.service';

const DEFAULT_MAX_OUTPUT_TOKENS = 700;

interface PreparedRoleplayTurnContext {
  chat: Chat;
  modelEntry: AiModelCatalogEntry;
  decryptedApiKey: string | undefined;
  streamMode: 'new' | 'continue';
  incompleteMessage: Message | null;
  diceRollEvent: MessageDiceRollEvent | null;
  turnUserMessageSequence: number | null;
}

@Injectable()
export class RoleplayTurnService {
  private readonly logger = new Logger(RoleplayTurnService.name);

  constructor(
    private readonly chatBaseService: ChatBaseService,
    private readonly gameStateService: GameStateService,
    private readonly roleplayStatePatchService: RoleplayStatePatchService,
    private readonly diceService: DiceService,
    private readonly gameStateRepository: GameStateRepository,
    private readonly chatCharacterRepository: ChatCharacterRepository,
    private readonly messageRepository: MessageRepository,
    private readonly generationLockService: ChatGenerationLockService,
    private readonly aiCredentialResolverService: AiCredentialResolverService,
    private readonly turnStreamSupportService: TurnStreamSupportService,
    private readonly memoryCompactionService: MemoryCompactionService,
    private readonly aiService: AiService,
    private readonly promptBuilderService: PromptBuilderService,
  ) {}

  async createChat(userId: string, dto: CreateRoleplayChatDto) {
    this.assertUniqueParticipants(dto.participants);
    const participantIds = dto.participants.map((entry) => entry.characterId);
    const charactersById =
      await this.turnStreamSupportService.validateCharactersForNewChat(
        userId,
        participantIds,
      );
    const modelEntry = this.aiService.resolveActiveModel(
      dto.activeProvider,
      dto.activeModelKey,
    );
    const personaContext =
      await this.turnStreamSupportService.resolvePersonaSnapshot(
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
        initialScenario: dto.initialGameState?.initialScenario?.trim() || null,
        attributes: dto.initialGameState?.attributes ?? [],
        inventory: dto.initialGameState?.inventory ?? [],
        npcNotes: dto.initialGameState?.npcNotes ?? [],
        activeStatuses: dto.initialGameState?.activeStatuses ?? [],
      },
    });

    return {
      ...this.turnStreamSupportService.mapCreatedChat(
        bundle.chat,
        bundle.chatCharacters,
      ),
      gameState: this.gameStateService.toGameStateView(bundle.gameState),
      initialMessages: this.turnStreamSupportService.mapInitialMessages(
        bundle.initialMessages,
      ),
    };
  }

  async continueInNewChat(
    userId: string,
    chatId: string,
    dto: ContinueInNewChatDto,
  ) {
    const sourceChat = await this.chatBaseService.getOwnedChat(userId, chatId);
    this.assertRoleplayMode(sourceChat);

    const [sourceParticipants, sourceGameState] = await Promise.all([
      this.chatCharacterRepository.findByChatIdWithCharacter(chatId),
      this.gameStateRepository.findByChatId(chatId),
    ]);
    if (!sourceGameState) {
      throw new GameStateNotFoundException();
    }

    const trimmedSummary = dto.summaryText.trim();
    const resolvedTitle = dto.title?.trim() || `${sourceChat.title || 'Partida'} — Continuación`;

    const bundle = await this.gameStateRepository.createRoleplayChatBundle({
      userId,
      personaId: sourceChat.personaId,
      personaSnapshot: sourceChat.personaSnapshot,
      title: resolvedTitle.slice(0, 160),
      activeProvider: sourceChat.activeProvider,
      activeModelKey: sourceChat.activeModelKey,
      maxOutputTokens: sourceChat.maxOutputTokens,
      diceBiasMode: sourceChat.diceBiasMode,
      participants: sourceParticipants.map((participant) => ({
        characterId: participant.characterId,
        roleInChat: participant.roleInChat,
        isActiveInScene: participant.isActiveInScene,
        localNotes: participant.localNotes,
      })),
      welcomeMessageContent: null,
      initialMemorySummary: {
        summaryText: trimmedSummary,
        tokenCount: this.promptBuilderService.estimateTokenCount(trimmedSummary),
      },
      initialGameState: {
        location: sourceGameState.location,
        currentObjective: sourceGameState.currentObjective,
        initialScenario: sourceGameState.initialScenario,
        attributes: sourceGameState.attributes,
        inventory: sourceGameState.inventory,
        npcNotes: sourceGameState.npcNotes,
        activeStatuses: sourceGameState.activeStatuses,
      },
    });

    return {
      ...this.turnStreamSupportService.mapCreatedChat(
        bundle.chat,
        bundle.chatCharacters,
      ),
      gameState: this.gameStateService.toGameStateView(bundle.gameState),
      initialMessages: [],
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

  async streamNewTurn(
    userId: string,
    chatId: string,
    content: string,
    rollToken: string | null | undefined,
    openStream: OpenSseStreamCallback,
  ): Promise<void> {
    await this.runLockedRoleplayStream(
      userId,
      chatId,
      openStream,
      async (lockedContext) => {
        const diceRollEvent = rollToken
          ? this.diceService.consumeRollToken(rollToken, chatId, userId)
          : null;

        const savedUserMessage = await this.messageRepository.insertNextMessage({
          chatId,
          senderRole: 'user',
          content: content.trim(),
          status: 'valid',
          rpgEvent: diceRollEvent ? { diceRoll: diceRollEvent } : null,
        });

        return {
          ...lockedContext,
          streamMode: 'new',
          incompleteMessage: null,
          diceRollEvent,
          turnUserMessageSequence: savedUserMessage.sequence,
        };
      },
    );
  }

  async streamRetryTurn(
    userId: string,
    chatId: string,
    rollToken: string | null | undefined,
    openStream: OpenSseStreamCallback,
  ): Promise<void> {
    await this.runLockedRoleplayStream(
      userId,
      chatId,
      openStream,
      async (lockedContext) => {
        const latestMessage =
          await this.messageRepository.findLatestNonInvalidatedMessage(chatId);
        if (!latestMessage || latestMessage.senderRole !== 'user') {
          throw new NoRetryableMessageException();
        }

        const diceRollEvent = rollToken
          ? this.diceService.consumeRollToken(rollToken, chatId, userId)
          : (latestMessage.rpgEvent?.diceRoll ?? null);

        return {
          ...lockedContext,
          streamMode: 'new',
          incompleteMessage: null,
          diceRollEvent,
          turnUserMessageSequence: latestMessage.sequence,
        };
      },
    );
  }

  async streamRegenerateTurn(
    userId: string,
    chatId: string,
    openStream: OpenSseStreamCallback,
  ): Promise<void> {
    await this.runLockedRoleplayStream(
      userId,
      chatId,
      openStream,
      async (lockedContext) => {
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

        const hasEffectiveAssistantResponse = trailingAssistantMessages.some(
          (message) =>
            message.status === 'valid' || message.status === 'incomplete',
        );

        const restoredState =
          await this.gameStateRepository.invalidateMessagesAndRestoreSnapshot({
            chatId,
            displacedMessageIds: trailingAssistantMessages.map(
              (message) => message.id,
            ),
            shouldRestoreSnapshot: hasEffectiveAssistantResponse,
            expectedTurnUserSequence: lastUserMessage.sequence,
          });
        if (!restoredState) {
          throw new GameStateNotFoundException();
        }

        return {
          ...lockedContext,
          streamMode: 'new',
          incompleteMessage: null,
          diceRollEvent: lastUserMessage.rpgEvent?.diceRoll ?? null,
          turnUserMessageSequence: lastUserMessage.sequence,
        };
      },
    );
  }

  async streamContinueTurn(
    userId: string,
    chatId: string,
    openStream: OpenSseStreamCallback,
  ): Promise<void> {
    await this.runLockedRoleplayStream(
      userId,
      chatId,
      openStream,
      async (lockedContext) => {
        const latestMessage =
          await this.messageRepository.findLatestNonInvalidatedMessage(chatId);
        const isContinuable =
          latestMessage !== null &&
          latestMessage.senderRole === 'assistant' &&
          latestMessage.status === 'incomplete';

        if (!isContinuable) {
          throw new NoIncompleteMessageException();
        }

        const lastUserMessage =
          await this.messageRepository.findLatestValidUserMessage(chatId);

        return {
          ...lockedContext,
          streamMode: 'continue',
          incompleteMessage: latestMessage,
          diceRollEvent: null,
          turnUserMessageSequence: lastUserMessage?.sequence ?? null,
        };
      },
    );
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
      const hasEffectiveAssistantResponse = displacedMessages.some(
        (message) =>
          message.senderRole === 'assistant' &&
          (message.status === 'valid' || message.status === 'incomplete'),
      );

      const { replacedMessage, gameState } =
        await this.gameStateRepository.invalidateReplaceUserTurnAndRestoreSnapshot(
          {
            chatId,
            displacedMessageIds: displacedIds,
            newUserContent: dto.content.trim(),
            shouldRestoreSnapshot: hasEffectiveAssistantResponse,
            expectedTurnUserSequence: lastUserMessage.sequence,
          },
        );

      if (!gameState) {
        throw new GameStateNotFoundException();
      }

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
        restoredGameState: this.gameStateService.toGameStateView(gameState),
        requiresResponseRetry: true,
      };
    } finally {
      this.generationLockService.releaseLock(chatId);
    }
  }

  private async runLockedRoleplayStream(
    userId: string,
    chatId: string,
    openStream: OpenSseStreamCallback,
    prepareTurn: (lockedContext: {
      chat: Chat;
      modelEntry: AiModelCatalogEntry;
      decryptedApiKey: string | undefined;
    }) => Promise<PreparedRoleplayTurnContext>,
  ): Promise<void> {
    const lockedContext = await this.validateAndLockRoleplayChat(userId, chatId);
    let sseSession: SseStreamSession | null = null;
    let shouldScheduleCompaction = false;

    try {
      const preparedContext = await prepareTurn(lockedContext);
      sseSession = openStream();
      shouldScheduleCompaction = await this.executePreparedTurn(
        preparedContext,
        sseSession.sendEvent,
        sseSession.abortSignal,
      );
    } finally {
      sseSession?.close();
      this.generationLockService.releaseLock(chatId);
      if (shouldScheduleCompaction) {
        this.memoryCompactionService.scheduleAutoCompactionIfNeeded(
          userId,
          chatId,
        );
      }
    }
  }

  private async executePreparedTurn(
    preparedContext: PreparedRoleplayTurnContext,
    sendEvent: SseStreamSession['sendEvent'],
    abortSignal: AbortSignal,
  ): Promise<boolean> {
    const chatId = preparedContext.chat.id;
    const streamState = this.turnStreamSupportService.createEmptyStreamState();
    let gmChatCharacterId: string | null = null;

    this.logger.log(
      `Executing roleplay turn (${preparedContext.streamMode}) for chat ${chatId} via ${preparedContext.chat.activeProvider}/${preparedContext.modelEntry.modelKey}`,
    );

    try {
      sendEvent({ event: 'status', payload: { stage: 'building_context' } });
      const [currentGameState, sharedContext] = await Promise.all([
        this.gameStateService.getExistingGameState(chatId),
        this.turnStreamSupportService.loadSharedTurnContext(chatId),
      ]);
      const promptBuildResult = this.buildGameMasterPrompt(
        preparedContext,
        currentGameState,
        sharedContext,
      );
      gmChatCharacterId = promptBuildResult.gmChatCharacterId;

      sendEvent({ event: 'status', payload: { stage: 'awaiting_model' } });
      await this.turnStreamSupportService.streamAiOutput(
        {
          provider: preparedContext.chat.activeProvider,
          providerModelId: preparedContext.modelEntry.providerModelId,
          messages: promptBuildResult.messages,
          maxOutputTokens: preparedContext.chat.maxOutputTokens,
          decryptedApiKey: preparedContext.decryptedApiKey,
          abortSignal,
        },
        streamState,
        sendEvent,
      );

      const narrationForPatch =
        preparedContext.streamMode === 'continue' &&
        preparedContext.incompleteMessage
          ? `${preparedContext.incompleteMessage.content}${streamState.generatedText}`
          : streamState.generatedText;

      const patchOutcome =
        await this.roleplayStatePatchService.extractAndApplyPatchIfNeeded({
          chat: preparedContext.chat,
          activeModelEntry: preparedContext.modelEntry,
          decryptedApiKey: preparedContext.decryptedApiKey,
          streamMode: preparedContext.streamMode,
          finishReason: streamState.finishReason,
          narrationText: narrationForPatch,
          currentGameState,
          diceRollEvent: preparedContext.diceRollEvent,
          turnUserMessageSequence: preparedContext.turnUserMessageSequence,
          sendEvent,
        });

      if (patchOutcome.patchUsage && streamState.usageMetrics) {
        const baseCost = Number(streamState.usageMetrics.estimatedCostUsd ?? '0');
        const patchCost = Number(patchOutcome.patchUsage.estimatedCostUsd ?? '0');
        streamState.usageMetrics = {
          ...streamState.usageMetrics,
          promptTokens:
            (streamState.usageMetrics.promptTokens ?? 0) +
            (patchOutcome.patchUsage.promptTokens ?? 0),
          completionTokens:
            (streamState.usageMetrics.completionTokens ?? 0) +
            (patchOutcome.patchUsage.completionTokens ?? 0),
          estimatedCostUsd: (baseCost + patchCost).toFixed(8),
        };
      }

      await this.turnStreamSupportService.persistAndEmitOutcome({
        chatId,
        modelEntry: preparedContext.modelEntry,
        streamMode: preparedContext.streamMode,
        incompleteMessage: preparedContext.incompleteMessage,
        speakerChatCharacterId: gmChatCharacterId,
        streamState,
        rpgEvent: patchOutcome.rpgEvent,
        sendEvent,
      });
      return (
        !abortSignal.aborted &&
        streamState.generatedText.trim().length > 0 &&
        streamState.finishReason === 'stop'
      );
    } catch (caughtError: unknown) {
      await this.turnStreamSupportService.handleTurnStreamFailure({
        chatId,
        modelEntry: preparedContext.modelEntry,
        streamMode: preparedContext.streamMode,
        incompleteMessage: preparedContext.incompleteMessage,
        speakerChatCharacterId: gmChatCharacterId,
        streamState,
        caughtError,
        sendEvent,
      });
      return false;
    }
  }

  private assertUniqueParticipants(
    participants: CreateRoleplayChatDto['participants'],
  ): void {
    const seenCharacterIds = new Set<string>();
    for (const participant of participants) {
      if (seenCharacterIds.has(participant.characterId)) {
        throw new CharacterAlreadyInChatException();
      }
      seenCharacterIds.add(participant.characterId);
    }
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
    const decryptedApiKey =
      await this.aiCredentialResolverService.resolveDecryptedApiKey(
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

  private buildGameMasterPrompt(
    preparedContext: PreparedRoleplayTurnContext,
    currentGameState: GameState,
    sharedContext: LoadedSharedTurnContext,
  ) {
    const promptMessages = this.promptBuilderService.buildMessages({
      mode: 'roleplay_game',
      characters: sharedContext.chatCharacters.map((link) => ({
        name: link.character.name,
        roleInChat: link.roleInChat,
        personality: link.character.personality,
        localNotes: link.localNotes,
        isActiveInScene: link.isActiveInScene,
      })),
      personaSnapshot: preparedContext.chat.personaSnapshot,
      lorebookEntries: sharedContext.matchedLorebookEntries.map((entry) => ({
        title: entry.title,
        content: entry.content,
        priority: entry.priority,
      })),
      memorySummaries: sharedContext.memorySummaries.map((summary) => ({
        summaryText: summary.summaryText,
        endSequence: summary.endSequence,
      })),
      gameState: {
        location: currentGameState.location,
        currentObjective: currentGameState.currentObjective,
        initialScenario: currentGameState.initialScenario,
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
      recentMessages: sharedContext.contextMessages.map((message) => ({
        senderRole: message.senderRole,
        content: message.content,
      })),
      contextWindowTokens: preparedContext.modelEntry.contextWindowTokens,
      maxOutputTokens: preparedContext.chat.maxOutputTokens,
    });

    if (preparedContext.streamMode === 'continue') {
      promptMessages.push({
        role: 'user',
        content:
          'Continúa la narración anterior del Maestro de Juego exactamente desde la última palabra donde se cortó, sin repetir texto ni añadir encabezados ni explicaciones.',
      });
    }

    const gmSpeaker =
      sharedContext.activeLinks.find(
        (link) => link.roleInChat === 'game_master',
      ) ??
      sharedContext.activeLinks[0] ??
      null;

    return {
      messages: promptMessages,
      gmChatCharacterId: gmSpeaker ? gmSpeaker.id : null,
    };
  }
}
