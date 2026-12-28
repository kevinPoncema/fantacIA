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
import type { Message } from '../../shared/entities/message.entity';
import {
  ChatModeMismatchException,
  NoIncompleteMessageException,
  NoRetryableMessageException,
  NotLastUserTurnException,
} from '../../shared/exceptions/chat.exceptions';
import { ChatCharacterRepository } from '../../shared/repositories/chat-character.repository';
import { ChatRepository } from '../../shared/repositories/chat.repository';
import { MessageRepository } from '../../shared/repositories/message.repository';
import { AiCredentialResolverService } from '../../shared/services/ai-credential-resolver.service';
import { ChatBaseService } from '../../shared/services/chat-base.service';
import { ChatGenerationLockService } from '../../shared/services/chat-generation-lock.service';
import { MemoryCompactionService } from '../../shared/services/memory-compaction.service';
import { TurnStreamSupportService } from '../../shared/services/turn-stream-support.service';
import type { ContinueInNewChatDto } from '../../shared/dto/chat.dto';
import type {
  CreateStandardChatDto,
  EditLastUserMessageDto,
} from '../dto/character-chat.dto';

const DEFAULT_MAX_OUTPUT_TOKENS = 600;

interface PreparedStandardTurnContext {
  chat: Chat;
  modelEntry: AiModelCatalogEntry;
  decryptedApiKey: string | undefined;
  streamMode: 'new' | 'continue';
  incompleteMessage: Message | null;
}

@Injectable()
export class CharacterChatTurnService {
  private readonly logger = new Logger(CharacterChatTurnService.name);

  constructor(
    private readonly chatBaseService: ChatBaseService,
    private readonly chatRepository: ChatRepository,
    private readonly chatCharacterRepository: ChatCharacterRepository,
    private readonly messageRepository: MessageRepository,
    private readonly generationLockService: ChatGenerationLockService,
    private readonly aiCredentialResolverService: AiCredentialResolverService,
    private readonly turnStreamSupportService: TurnStreamSupportService,
    private readonly memoryCompactionService: MemoryCompactionService,
    private readonly aiService: AiService,
    private readonly promptBuilderService: PromptBuilderService,
  ) {}

  async createChat(userId: string, dto: CreateStandardChatDto) {
    const uniqueCharacterIds = [...new Set(dto.characterIds)];
    const charactersById =
      await this.turnStreamSupportService.validateCharactersForNewChat(
        userId,
        uniqueCharacterIds,
      );
    const validatedCharacters = uniqueCharacterIds.map(
      (characterId) => charactersById.get(characterId) as Character,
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

    const includeWelcomeMessage = dto.includeWelcomeMessage ?? true;
    const primaryCharacter = validatedCharacters[0];
    const participants = validatedCharacters.map((character, index) => ({
      characterId: character.id,
      roleInChat: index === 0 ? ('primary' as const) : ('companion' as const),
      isActiveInScene: true,
      localNotes: null,
    }));

    const createdBundle = await this.chatRepository.createChatWithParticipants({
      userId,
      personaId: personaContext.personaId,
      personaSnapshot: personaContext.personaSnapshot,
      title: dto.title?.trim() ?? null,
      mode: 'standard_chat',
      activeProvider: dto.activeProvider as AiProvider,
      activeModelKey: modelEntry.modelKey,
      maxOutputTokens: dto.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      diceBiasMode: 'fair',
      participants,
      welcomeMessageContent: includeWelcomeMessage
        ? primaryCharacter.welcomeMessage
        : null,
    });

    return {
      ...this.turnStreamSupportService.mapCreatedChat(
        createdBundle.chat,
        createdBundle.chatCharacters,
      ),
      initialMessages: this.turnStreamSupportService.mapInitialMessages(
        createdBundle.initialMessages,
      ),
    };
  }

  async continueInNewChat(
    userId: string,
    chatId: string,
    dto: ContinueInNewChatDto,
  ) {
    const sourceChat = await this.chatBaseService.getOwnedChat(userId, chatId);
    this.assertStandardChatMode(sourceChat);

    const sourceParticipants =
      await this.chatCharacterRepository.findByChatIdWithCharacter(chatId);
    const trimmedSummary = dto.summaryText.trim();
    const resolvedTitle = dto.title?.trim() || `${sourceChat.title || 'Conversación'} — Continuación`;

    const createdBundle = await this.chatRepository.createChatWithParticipants({
      userId,
      personaId: sourceChat.personaId,
      personaSnapshot: sourceChat.personaSnapshot,
      title: resolvedTitle.slice(0, 160),
      mode: 'standard_chat',
      activeProvider: sourceChat.activeProvider,
      activeModelKey: sourceChat.activeModelKey,
      maxOutputTokens: sourceChat.maxOutputTokens,
      diceBiasMode: 'fair',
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
    });

    return {
      ...this.turnStreamSupportService.mapCreatedChat(
        createdBundle.chat,
        createdBundle.chatCharacters,
      ),
      initialMessages: [],
    };
  }

  async streamNewMessageTurn(
    userId: string,
    chatId: string,
    content: string,
    openStream: OpenSseStreamCallback,
  ): Promise<void> {
    await this.runLockedStandardStream(
      userId,
      chatId,
      openStream,
      async (lockedContext) => {
        await this.messageRepository.insertNextMessage({
          chatId: lockedContext.chat.id,
          senderRole: 'user',
          content: content.trim(),
          status: 'valid',
        });
        return {
          ...lockedContext,
          streamMode: 'new',
          incompleteMessage: null,
        };
      },
    );
  }

  async streamRetryTurn(
    userId: string,
    chatId: string,
    openStream: OpenSseStreamCallback,
  ): Promise<void> {
    await this.runLockedStandardStream(
      userId,
      chatId,
      openStream,
      async (lockedContext) => {
        const latestMessage =
          await this.messageRepository.findLatestNonInvalidatedMessage(chatId);
        if (!latestMessage || latestMessage.senderRole !== 'user') {
          throw new NoRetryableMessageException();
        }
        return {
          ...lockedContext,
          streamMode: 'new',
          incompleteMessage: null,
        };
      },
    );
  }

  async streamRegenerateTurn(
    userId: string,
    chatId: string,
    openStream: OpenSseStreamCallback,
  ): Promise<void> {
    await this.runLockedStandardStream(
      userId,
      chatId,
      openStream,
      async (lockedContext) => {
        const lastUserMessage =
          await this.messageRepository.findLatestValidUserMessage(chatId);
        if (!lastUserMessage) {
          throw new NotLastUserTurnException();
        }

        const trailingMessages = (
          await this.messageRepository.findNonInvalidatedFromSequence(
            chatId,
            lastUserMessage.sequence + 1,
          )
        ).filter((message) => message.senderRole === 'assistant');

        if (trailingMessages.length === 0) {
          throw new NotLastUserTurnException();
        }

        await this.messageRepository.invalidateMessagesByIds(
          trailingMessages.map((message) => message.id),
        );
        return {
          ...lockedContext,
          streamMode: 'new',
          incompleteMessage: null,
        };
      },
    );
  }

  async streamContinueTurn(
    userId: string,
    chatId: string,
    openStream: OpenSseStreamCallback,
  ): Promise<void> {
    await this.runLockedStandardStream(
      userId,
      chatId,
      openStream,
      async (lockedContext) => {
        const latestMessage =
          await this.messageRepository.findLatestNonInvalidatedMessage(chatId);
        const isContinuableAssistantMessage =
          latestMessage !== null &&
          latestMessage.senderRole === 'assistant' &&
          latestMessage.status === 'incomplete';

        if (!isContinuableAssistantMessage) {
          throw new NoIncompleteMessageException();
        }

        return {
          ...lockedContext,
          streamMode: 'continue',
          incompleteMessage: latestMessage,
        };
      },
    );
  }

  async editLastUserTurn(
    userId: string,
    chatId: string,
    dto: EditLastUserMessageDto,
  ) {
    const chat = await this.chatBaseService.getOwnedChat(userId, chatId);
    this.assertStandardChatMode(chat);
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
        requiresResponseRetry: true,
      };
    } finally {
      this.generationLockService.releaseLock(chatId);
    }
  }

  private async runLockedStandardStream(
    userId: string,
    chatId: string,
    openStream: OpenSseStreamCallback,
    prepareTurn: (lockedContext: {
      chat: Chat;
      modelEntry: AiModelCatalogEntry;
      decryptedApiKey: string | undefined;
    }) => Promise<PreparedStandardTurnContext>,
  ): Promise<void> {
    const lockedContext = await this.validateAndLockStandardChat(userId, chatId);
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
    preparedContext: PreparedStandardTurnContext,
    sendEvent: SseStreamSession['sendEvent'],
    abortSignal: AbortSignal,
  ): Promise<boolean> {
    const chatId = preparedContext.chat.id;
    const streamState = this.turnStreamSupportService.createEmptyStreamState();
    let primarySpeakerChatCharacterId: string | null = null;

    this.logger.log(
      `Executing standard chat turn (${preparedContext.streamMode}) for chat ${chatId} via ${preparedContext.chat.activeProvider}/${preparedContext.modelEntry.modelKey}`,
    );

    try {
      sendEvent({ event: 'status', payload: { stage: 'building_context' } });
      const promptBuildResult = await this.buildTurnPrompt(preparedContext);
      primarySpeakerChatCharacterId =
        promptBuildResult.primarySpeakerChatCharacterId;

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

      await this.turnStreamSupportService.persistAndEmitOutcome({
        chatId,
        modelEntry: preparedContext.modelEntry,
        streamMode: preparedContext.streamMode,
        incompleteMessage: preparedContext.incompleteMessage,
        speakerChatCharacterId: primarySpeakerChatCharacterId,
        streamState,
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
        speakerChatCharacterId: primarySpeakerChatCharacterId,
        streamState,
        caughtError,
        sendEvent,
      });
      return false;
    }
  }

  private async validateAndLockStandardChat(
    userId: string,
    chatId: string,
  ): Promise<{
    chat: Chat;
    modelEntry: AiModelCatalogEntry;
    decryptedApiKey: string | undefined;
  }> {
    const chat = await this.chatBaseService.getOwnedChat(userId, chatId);
    this.assertStandardChatMode(chat);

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

  private assertStandardChatMode(chat: Chat): void {
    if (chat.mode !== 'standard_chat') {
      throw new ChatModeMismatchException();
    }
  }

  private async buildTurnPrompt(preparedContext: PreparedStandardTurnContext) {
    const sharedContext =
      await this.turnStreamSupportService.loadSharedTurnContext(
        preparedContext.chat.id,
      );

    const speakerNamesByLinkId = new Map(
      sharedContext.chatCharacters.map((link) => [link.id, link.character.name]),
    );
    const promptMessages = this.promptBuilderService.buildMessages({
      mode: 'standard_chat',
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
      recentMessages: sharedContext.contextMessages.map((message) => ({
        senderRole: message.senderRole,
        content: message.content,
        speakerName: message.chatCharacterId
          ? (speakerNamesByLinkId.get(message.chatCharacterId) ?? null)
          : null,
      })),
      contextWindowTokens: preparedContext.modelEntry.contextWindowTokens,
      maxOutputTokens: preparedContext.chat.maxOutputTokens,
    });

    if (preparedContext.streamMode === 'continue') {
      promptMessages.push({
        role: 'user',
        content:
          'Continúa el mensaje anterior exactamente desde la última palabra donde se cortó, manteniendo el mismo estilo y voz narrativa. No repitas texto ya escrito ni añadas prefijos, nombres entre corchetes ni explicaciones.',
      });
    }

    const primarySpeaker =
      sharedContext.activeLinks.find((link) => link.roleInChat === 'primary') ??
      sharedContext.activeLinks[0] ??
      null;

    return {
      messages: promptMessages,
      primarySpeakerChatCharacterId: primarySpeaker ? primarySpeaker.id : null,
    };
  }
}
