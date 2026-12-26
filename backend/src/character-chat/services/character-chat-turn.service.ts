import { Injectable } from '@nestjs/common';
import type {
  AiModelCatalogEntry,
  AiProvider,
} from '../../ai/catalogs/ai-provider.types';
import type { AiUsageMetrics } from '../../ai/adapters/ai-provider.interface';
import { AiService } from '../../ai/services/ai.service';
import { PromptBuilderService } from '../../ai/services/prompt-builder.service';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import { DomainException } from '../../common/exceptions/domain.exception';
import type { SseFinishReason, SseStreamEvent } from '../../common/types/sse-events.types';
import type { Character } from '../../shared/entities/character.entity';
import type { ChatCharacter } from '../../shared/entities/chat-character.entity';
import type { Chat } from '../../shared/entities/chat.entity';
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
import { ChatRepository } from '../../shared/repositories/chat.repository';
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
  CreateStandardChatDto,
  EditLastUserMessageDto,
} from '../dto/character-chat.dto';

const DEFAULT_MAX_OUTPUT_TOKENS = 600;
const LOREBOOK_LOOKBACK_MESSAGES = 6;

export interface PreparedStandardTurnContext {
  chat: Chat;
  modelEntry: AiModelCatalogEntry;
  decryptedApiKey: string | undefined;
  streamMode: 'new' | 'continue';
  incompleteMessage: Message | null;
}

interface StreamAccumulationResult {
  generatedText: string;
  finishReason: SseFinishReason;
  usageMetrics: AiUsageMetrics | null;
}

@Injectable()
export class CharacterChatTurnService {
  constructor(
    private readonly chatBaseService: ChatBaseService,
    private readonly characterService: CharacterService,
    private readonly chatRepository: ChatRepository,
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

  async createChat(userId: string, dto: CreateStandardChatDto) {
    const uniqueCharacterIds = [...new Set(dto.characterIds)];
    const validatedCharacters = await this.validateCharactersForNewChat(
      userId,
      uniqueCharacterIds,
    );
    const modelEntry = this.aiService.resolveActiveModel(
      dto.activeProvider,
      dto.activeModelKey,
    );
    const personaContext = await this.resolvePersonaSnapshot(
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
      ...this.mapCreatedChatBundle(createdBundle.chat, createdBundle.chatCharacters),
      initialMessages: createdBundle.initialMessages.map((message) => ({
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

  async prepareNewMessageTurn(
    userId: string,
    chatId: string,
    content: string,
  ): Promise<PreparedStandardTurnContext> {
    const context = await this.validateAndLockStandardChat(userId, chatId);

    try {
      await this.messageRepository.insertNextMessage({
        chatId: context.chat.id,
        senderRole: 'user',
        content: content.trim(),
        status: 'valid',
      });
      return { ...context, streamMode: 'new', incompleteMessage: null };
    } catch (caughtError: unknown) {
      this.generationLockService.releaseLock(chatId);
      throw caughtError;
    }
  }

  async prepareRetryTurn(
    userId: string,
    chatId: string,
  ): Promise<PreparedStandardTurnContext> {
    const context = await this.validateAndLockStandardChat(userId, chatId);

    try {
      const latestMessage =
        await this.messageRepository.findLatestNonInvalidatedMessage(chatId);
      if (!latestMessage || latestMessage.senderRole !== 'user') {
        throw new NoRetryableMessageException();
      }
      return { ...context, streamMode: 'new', incompleteMessage: null };
    } catch (caughtError: unknown) {
      this.generationLockService.releaseLock(chatId);
      throw caughtError;
    }
  }

  async prepareRegenerateTurn(
    userId: string,
    chatId: string,
  ): Promise<PreparedStandardTurnContext> {
    const context = await this.validateAndLockStandardChat(userId, chatId);

    try {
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
      return { ...context, streamMode: 'new', incompleteMessage: null };
    } catch (caughtError: unknown) {
      this.generationLockService.releaseLock(chatId);
      throw caughtError;
    }
  }

  async prepareContinueTurn(
    userId: string,
    chatId: string,
  ): Promise<PreparedStandardTurnContext> {
    const context = await this.validateAndLockStandardChat(userId, chatId);

    try {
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
        ...context,
        streamMode: 'continue',
        incompleteMessage: latestMessage,
      };
    } catch (caughtError: unknown) {
      this.generationLockService.releaseLock(chatId);
      throw caughtError;
    }
  }

  async executePreparedTurn(
    preparedContext: PreparedStandardTurnContext,
    sendEvent: (streamEvent: SseStreamEvent) => void,
    abortSignal: AbortSignal,
  ): Promise<void> {
    const chatId = preparedContext.chat.id;

    try {
      sendEvent({ event: 'status', payload: { stage: 'building_context' } });
      const promptBuildResult = await this.buildTurnPrompt(preparedContext);

      sendEvent({ event: 'status', payload: { stage: 'awaiting_model' } });
      const streamOutcome = await this.streamAssistantOutput(
        preparedContext,
        promptBuildResult.messages,
        sendEvent,
        abortSignal,
      );

      await this.persistAndEmitOutcome(
        preparedContext,
        promptBuildResult.primarySpeakerChatCharacterId,
        streamOutcome,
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

  private async validateCharactersForNewChat(
    userId: string,
    characterIds: string[],
  ): Promise<Character[]> {
    const resolvedCharacters: Character[] = [];
    for (const characterId of characterIds) {
      const character = await this.characterService.getReadableCharacter(
        userId,
        characterId,
      );
      if (character.status === 'archived') {
        throw new CharacterArchivedException();
      }
      resolvedCharacters.push(character);
    }
    return resolvedCharacters;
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
    const decryptedApiKey = await this.resolveDecryptedApiKey(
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

  private async buildTurnPrompt(preparedContext: PreparedStandardTurnContext) {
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

    const speakerNamesByLinkId = new Map(
      chatCharacters.map((link) => [link.id, link.character.name]),
    );
    const promptMessages = this.promptBuilderService.buildMessages({
      mode: 'standard_chat',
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
      recentMessages: contextMessages.map((message) => ({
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
        role: 'system',
        content:
          'Continúa exactamente desde donde se cortó tu último mensaje anterior, sin repetir el texto ya escrito.',
      });
    }

    const primarySpeaker =
      activeLinks.find((link) => link.roleInChat === 'primary') ??
      activeLinks[0] ??
      null;

    return {
      messages: promptMessages,
      primarySpeakerChatCharacterId: primarySpeaker ? primarySpeaker.id : null,
    };
  }

  private async streamAssistantOutput(
    preparedContext: PreparedStandardTurnContext,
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

  private async persistAndEmitOutcome(
    preparedContext: PreparedStandardTurnContext,
    primarySpeakerChatCharacterId: string | null,
    streamOutcome: StreamAccumulationResult,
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
          chatCharacterId: primarySpeakerChatCharacterId,
          finishReason: 'aborted',
        },
      });
      return;
    }

    const savedMessage = await this.messageRepository.insertNextMessage({
      chatId: preparedContext.chat.id,
      chatCharacterId: primarySpeakerChatCharacterId,
      senderRole: 'assistant',
      content: streamOutcome.generatedText,
      status: resolvedStatus,
      providerModelId:
        streamOutcome.usageMetrics?.providerModelId ??
        preparedContext.modelEntry.providerModelId,
      promptTokens: streamOutcome.usageMetrics?.promptTokens ?? null,
      completionTokens: streamOutcome.usageMetrics?.completionTokens ?? null,
      estimatedCostUsd: streamOutcome.usageMetrics?.estimatedCostUsd ?? null,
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
    preparedContext: PreparedStandardTurnContext,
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

  private mapCreatedChatBundle(chat: Chat, linkedCharacters: ChatCharacter[]) {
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
