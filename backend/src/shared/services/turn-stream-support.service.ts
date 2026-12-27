import { Injectable, Logger } from '@nestjs/common';
import type {
  AiChatMessage,
  AiUsageMetrics,
} from '../../ai/adapters/ai-provider.interface';
import type {
  AiModelCatalogEntry,
  AiProvider,
} from '../../ai/catalogs/ai-provider.types';
import { AiService } from '../../ai/services/ai.service';
import { DomainException } from '../../common/exceptions/domain.exception';
import type {
  SseFinishReason,
  SseStreamEvent,
} from '../../common/types/sse-events.types';
import type { Character } from '../entities/character.entity';
import type { ChatCharacter } from '../entities/chat-character.entity';
import type { Chat } from '../entities/chat.entity';
import type { MessageRpgEvent } from '../entities/domain.types';
import type { LorebookEntry } from '../entities/lorebook-entry.entity';
import type { MemorySummary } from '../entities/memory-summary.entity';
import type { Message } from '../entities/message.entity';
import { CharacterArchivedException } from '../exceptions/character.exceptions';
import { PersonaNotFoundException } from '../exceptions/persona.exceptions';
import { ChatCharacterRepository } from '../repositories/chat-character.repository';
import { LorebookEntryRepository } from '../repositories/lorebook-entry.repository';
import { MemorySummaryRepository } from '../repositories/memory-summary.repository';
import { MessageRepository } from '../repositories/message.repository';
import { PersonaRepository } from '../repositories/persona.repository';
import { resolveAvatarUrl } from './avatar-url.helper';
import { CharacterService } from './character.service';
import { LorebookMatcherService } from './lorebook-matcher.service';
import { formatPersonaSnapshot } from './persona-snapshot.helper';

const LOREBOOK_LOOKBACK_MESSAGES = 6;
const MAX_AUTO_CONTINUATIONS = 2;
const AUTO_CONTINUATION_USER_PROMPT =
  'Continúa el mensaje anterior exactamente desde la última palabra donde se cortó, manteniendo el mismo estilo y voz narrativa. No repitas texto ya escrito ni añadas prefijos, nombres entre corchetes ni explicaciones.';

export interface TurnStreamState {
  generatedText: string;
  finishReason: SseFinishReason;
  usageMetrics: AiUsageMetrics | null;
}

export interface LoadedSharedTurnContext {
  chatCharacters: ChatCharacter[];
  activeLinks: ChatCharacter[];
  memorySummaries: MemorySummary[];
  contextMessages: Message[];
  matchedLorebookEntries: LorebookEntry[];
}

export interface StreamAiTurnInput {
  provider: AiProvider;
  providerModelId: string;
  messages: AiChatMessage[];
  maxOutputTokens: number;
  decryptedApiKey: string | undefined;
  abortSignal: AbortSignal;
}

export interface PersistOutcomeInput {
  chatId: string;
  modelEntry: AiModelCatalogEntry;
  streamMode: 'new' | 'continue';
  incompleteMessage: Message | null;
  speakerChatCharacterId: string | null;
  streamState: TurnStreamState;
  rpgEvent?: MessageRpgEvent | null;
  sendEvent: (streamEvent: SseStreamEvent) => void;
}

export interface HandleTurnFailureInput {
  chatId: string;
  modelEntry: AiModelCatalogEntry;
  streamMode: 'new' | 'continue';
  incompleteMessage: Message | null;
  speakerChatCharacterId: string | null;
  streamState: TurnStreamState;
  caughtError: unknown;
  sendEvent: (streamEvent: SseStreamEvent) => void;
}

@Injectable()
export class TurnStreamSupportService {
  private readonly logger = new Logger(TurnStreamSupportService.name);

  constructor(
    private readonly characterService: CharacterService,
    private readonly personaRepository: PersonaRepository,
    private readonly chatCharacterRepository: ChatCharacterRepository,
    private readonly lorebookEntryRepository: LorebookEntryRepository,
    private readonly memorySummaryRepository: MemorySummaryRepository,
    private readonly messageRepository: MessageRepository,
    private readonly lorebookMatcherService: LorebookMatcherService,
    private readonly aiService: AiService,
  ) {}

  createEmptyStreamState(): TurnStreamState {
    return {
      generatedText: '',
      finishReason: 'stop',
      usageMetrics: null,
    };
  }

  async validateCharactersForNewChat(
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

  async resolvePersonaSnapshot(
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

  async loadSharedTurnContext(chatId: string): Promise<LoadedSharedTurnContext> {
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

    return {
      chatCharacters,
      activeLinks,
      memorySummaries,
      contextMessages,
      matchedLorebookEntries,
    };
  }

  async streamAiOutput(
    input: StreamAiTurnInput,
    streamState: TurnStreamState,
    sendEvent: (streamEvent: SseStreamEvent) => void,
  ): Promise<void> {
    await this.streamSinglePass(
      input,
      input.messages,
      streamState,
      sendEvent,
      false,
    );

    for (
      let continuationPass = 1;
      continuationPass <= MAX_AUTO_CONTINUATIONS;
      continuationPass++
    ) {
      if (
        streamState.finishReason !== 'length' ||
        input.abortSignal.aborted ||
        streamState.generatedText.trim().length === 0
      ) {
        break;
      }

      const previousLength = streamState.generatedText.length;
      const continuationMessages: AiChatMessage[] = [
        ...input.messages,
        { role: 'assistant', content: streamState.generatedText },
        { role: 'user', content: AUTO_CONTINUATION_USER_PROMPT },
      ];

      this.logger.log(
        `Auto-continuing truncated response (${continuationPass}/${MAX_AUTO_CONTINUATIONS}) for model ${input.providerModelId}`,
      );

      try {
        await this.streamSinglePass(
          input,
          continuationMessages,
          streamState,
          sendEvent,
          true,
        );
      } catch (caughtError: unknown) {
        if (input.abortSignal.aborted) {
          streamState.finishReason = 'aborted';
          break;
        }
        const errorDetail =
          caughtError instanceof Error ? caughtError.message : 'unknown error';
        this.logger.warn(
          `Auto-continuation pass ${continuationPass} failed (${errorDetail}); preserving already-generated text`,
        );
        streamState.finishReason = 'length';
        break;
      }

      if (streamState.generatedText.length === previousLength) {
        break;
      }
    }
  }

  private async streamSinglePass(
    input: StreamAiTurnInput,
    messages: AiChatMessage[],
    streamState: TurnStreamState,
    sendEvent: (streamEvent: SseStreamEvent) => void,
    isAutoContinuation: boolean,
  ): Promise<void> {
    let passUsage: AiUsageMetrics | null = null;
    let passFinishReason: SseFinishReason = 'stop';
    let hasNormalizedFirstContinuationChunk = false;
    let pendingContinuationPrefix = '';

    for await (const streamChunk of this.aiService.streamChat({
      provider: input.provider,
      providerModelId: input.providerModelId,
      messages,
      maxOutputTokens: input.maxOutputTokens,
      decryptedApiKey: input.decryptedApiKey,
      abortSignal: input.abortSignal,
    })) {
      if (streamChunk.type === 'token') {
        if (isAutoContinuation && !hasNormalizedFirstContinuationChunk) {
          pendingContinuationPrefix += streamChunk.content;
          if (
            pendingContinuationPrefix.length < 24 &&
            /^\s*\[[^\]]*$/.test(pendingContinuationPrefix)
          ) {
            continue;
          }
          const normalizedChunk = this.normalizeContinuationChunk(
            streamState.generatedText,
            pendingContinuationPrefix,
          );
          pendingContinuationPrefix = '';
          hasNormalizedFirstContinuationChunk = true;
          if (normalizedChunk.length > 0) {
            streamState.generatedText += normalizedChunk;
            sendEvent({ event: 'token', payload: { content: normalizedChunk } });
          }
          continue;
        }

        streamState.generatedText += streamChunk.content;
        sendEvent({ event: 'token', payload: { content: streamChunk.content } });
      }
      if (streamChunk.type === 'usage') {
        passUsage = streamChunk.usage;
      }
      if (streamChunk.type === 'done') {
        passFinishReason = streamChunk.finishReason;
      }
    }

    if (
      isAutoContinuation &&
      !hasNormalizedFirstContinuationChunk &&
      pendingContinuationPrefix.length > 0
    ) {
      const normalizedChunk = this.normalizeContinuationChunk(
        streamState.generatedText,
        pendingContinuationPrefix,
      );
      if (normalizedChunk.length > 0) {
        streamState.generatedText += normalizedChunk;
        sendEvent({ event: 'token', payload: { content: normalizedChunk } });
      }
    }

    streamState.finishReason = passFinishReason;
    if (passUsage) {
      streamState.usageMetrics = this.mergeUsageMetrics(
        streamState.usageMetrics,
        passUsage,
      );
      sendEvent({ event: 'usage', payload: streamState.usageMetrics });
    }
  }

  private mergeUsageMetrics(
    existingUsage: AiUsageMetrics | null,
    nextUsage: AiUsageMetrics,
  ): AiUsageMetrics {
    if (!existingUsage) {
      return nextUsage;
    }

    const totalCostUsd = this.sumNullableCostStrings(
      existingUsage.estimatedCostUsd,
      nextUsage.estimatedCostUsd,
    );

    return {
      providerModelId: nextUsage.providerModelId || existingUsage.providerModelId,
      promptTokens: this.sumNullableTokenCounts(
        existingUsage.promptTokens,
        nextUsage.promptTokens,
      ),
      completionTokens: this.sumNullableTokenCounts(
        existingUsage.completionTokens,
        nextUsage.completionTokens,
      ),
      estimatedCostUsd: totalCostUsd,
    };
  }

  private sumNullableTokenCounts(
    firstCount: number | null,
    secondCount: number | null,
  ): number | null {
    if (firstCount === null && secondCount === null) {
      return null;
    }
    return (firstCount ?? 0) + (secondCount ?? 0);
  }

  private sumNullableCostStrings(
    firstCost: string | null,
    secondCost: string | null,
  ): string | null {
    if (firstCost === null && secondCost === null) {
      return null;
    }
    const parsedSum =
      Number.parseFloat(firstCost ?? '0') +
      Number.parseFloat(secondCost ?? '0');
    return Number.isFinite(parsedSum) ? parsedSum.toFixed(8) : null;
  }

  async persistAndEmitOutcome(input: PersistOutcomeInput): Promise<void> {
    const {
      chatId,
      modelEntry,
      streamMode,
      incompleteMessage,
      speakerChatCharacterId,
      streamState,
      rpgEvent,
      sendEvent,
    } = input;

    const resolvedStatus: 'valid' | 'incomplete' =
      streamState.finishReason === 'stop' ? 'valid' : 'incomplete';

    if (streamMode === 'continue' && incompleteMessage) {
      const normalizedContinuation = this.normalizeContinuationChunk(
        incompleteMessage.content,
        streamState.generatedText,
      );
      const updatedMessage = await this.messageRepository.appendContinuedMessage(
        incompleteMessage,
        {
          appendedContent: normalizedContinuation,
          status:
            normalizedContinuation.trim().length === 0
              ? 'incomplete'
              : resolvedStatus,
          providerModelId:
            streamState.usageMetrics?.providerModelId ??
            modelEntry.providerModelId,
          promptTokens: streamState.usageMetrics?.promptTokens ?? null,
          completionTokens: streamState.usageMetrics?.completionTokens ?? null,
          estimatedCostUsd: streamState.usageMetrics?.estimatedCostUsd ?? null,
        },
      );

      sendEvent({
        event: 'done',
        payload: {
          messageId: updatedMessage.id,
          status: updatedMessage.status as 'valid' | 'incomplete',
          chatCharacterId: updatedMessage.chatCharacterId,
          finishReason: streamState.finishReason,
        },
      });
      return;
    }

    if (
      streamState.finishReason === 'aborted' &&
      streamState.generatedText.length === 0
    ) {
      sendEvent({
        event: 'done',
        payload: {
          messageId: '',
          status: 'incomplete',
          chatCharacterId: speakerChatCharacterId,
          finishReason: 'aborted',
        },
      });
      return;
    }

    // Evitar guardar mensajes assistant vacíos como incomplete (p. ej. si un modelo
    // de razonamiento consumió maxOutputTokens sin emitir texto visible).
    if (streamState.generatedText.trim().length === 0) {
      const failedMessageId = await this.persistFailedAttemptSafely(
        chatId,
        streamState.usageMetrics?.providerModelId ?? modelEntry.providerModelId,
      );
      this.logger.warn(
        `Model returned empty visible output for chat ${chatId} (${modelEntry.modelKey}, finishReason=${streamState.finishReason})`,
      );
      sendEvent({
        event: 'error',
        payload: {
          code: 'provider_error',
          retryable: true,
          message:
            'El modelo no devolvió texto visible (puede haber agotado tokens en razonamiento). Reintenta con otro modelo o aumenta el límite de tokens.',
          ...(failedMessageId ? { failedMessageId } : {}),
        },
      });
      return;
    }

    const cleanedGeneratedText = this.stripLeadingSpeakerPrefix(
      streamState.generatedText,
    );
    const savedMessage = await this.messageRepository.insertNextMessage({
      chatId,
      chatCharacterId: speakerChatCharacterId,
      senderRole: 'assistant',
      content: cleanedGeneratedText || streamState.generatedText,
      status: resolvedStatus,
      providerModelId:
        streamState.usageMetrics?.providerModelId ?? modelEntry.providerModelId,
      promptTokens: streamState.usageMetrics?.promptTokens ?? null,
      completionTokens: streamState.usageMetrics?.completionTokens ?? null,
      estimatedCostUsd: streamState.usageMetrics?.estimatedCostUsd ?? null,
      ...(rpgEvent !== undefined ? { rpgEvent } : {}),
    });

    sendEvent({
      event: 'done',
      payload: {
        messageId: savedMessage.id,
        status: resolvedStatus,
        chatCharacterId: savedMessage.chatCharacterId,
        finishReason: streamState.finishReason,
      },
    });
  }

  private stripLeadingSpeakerPrefix(rawText: string): string {
    return rawText.replace(/^\s*\[[^\]\n]{1,80}\]\s*:\s*/, '');
  }

  private normalizeContinuationChunk(
    existingContent: string,
    rawContinuation: string,
  ): string {
    const strippedPrefix = this.stripLeadingSpeakerPrefix(rawContinuation);
    if (strippedPrefix.length === 0) {
      return '';
    }
    const existingEndsWithWhitespace = /\s$/.test(existingContent);
    const continuationStartsWithPunctuationOrSpace =
      /^[\s.,;:!?…)\]»”'"]/.test(strippedPrefix);
    if (
      existingContent.length > 0 &&
      !existingEndsWithWhitespace &&
      !continuationStartsWithPunctuationOrSpace
    ) {
      return ` ${strippedPrefix}`;
    }
    return strippedPrefix;
  }

  async handleTurnStreamFailure(input: HandleTurnFailureInput): Promise<void> {
    const {
      chatId,
      modelEntry,
      streamMode,
      incompleteMessage,
      speakerChatCharacterId,
      streamState,
      caughtError,
      sendEvent,
    } = input;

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

    const diagnosticDetail =
      caughtError instanceof DomainException
        ? `${errorCode} (${caughtError.message})`
        : errorCode;

    this.logger.warn(
      `Turn stream failed for chat ${chatId} (${modelEntry.modelKey}): ${diagnosticDetail}`,
    );

    if (streamState.generatedText.length > 0) {
      await this.persistPartialOutputSafely(
        chatId,
        modelEntry,
        streamMode,
        incompleteMessage,
        speakerChatCharacterId,
        streamState,
      );
      sendEvent({
        event: 'error',
        payload: {
          code: errorCode,
          retryable,
          message: userMessage,
        },
      });
      return;
    }

    let failedMessageId: string | undefined;
    if (streamMode === 'new') {
      failedMessageId = await this.persistFailedAttemptSafely(
        chatId,
        modelEntry.providerModelId,
      );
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

  mapCreatedChat(chat: Chat, linkedCharacters: ChatCharacter[]) {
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

  mapInitialMessages(messages: Message[]) {
    return messages.map((message) => ({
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
    }));
  }

  private async persistPartialOutputSafely(
    chatId: string,
    modelEntry: AiModelCatalogEntry,
    streamMode: 'new' | 'continue',
    incompleteMessage: Message | null,
    speakerChatCharacterId: string | null,
    streamState: TurnStreamState,
  ): Promise<void> {
    try {
      if (streamMode === 'continue' && incompleteMessage) {
        await this.messageRepository.appendContinuedMessage(incompleteMessage, {
          appendedContent: streamState.generatedText,
          status: 'incomplete',
          providerModelId:
            streamState.usageMetrics?.providerModelId ??
            modelEntry.providerModelId,
          promptTokens: streamState.usageMetrics?.promptTokens ?? null,
          completionTokens: streamState.usageMetrics?.completionTokens ?? null,
          estimatedCostUsd: streamState.usageMetrics?.estimatedCostUsd ?? null,
        });
        return;
      }

      await this.messageRepository.insertNextMessage({
        chatId,
        chatCharacterId: speakerChatCharacterId,
        senderRole: 'assistant',
        content: streamState.generatedText,
        status: 'incomplete',
        providerModelId:
          streamState.usageMetrics?.providerModelId ??
          modelEntry.providerModelId,
        promptTokens: streamState.usageMetrics?.promptTokens ?? null,
        completionTokens: streamState.usageMetrics?.completionTokens ?? null,
        estimatedCostUsd: streamState.usageMetrics?.estimatedCostUsd ?? null,
      });
    } catch {
      this.logger.error(
        `Failed to persist partial incomplete output for chat ${chatId}`,
      );
    }
  }

  private async persistFailedAttemptSafely(
    chatId: string,
    providerModelId: string,
  ): Promise<string | undefined> {
    try {
      const failedMessage = await this.messageRepository.insertNextMessage({
        chatId,
        senderRole: 'assistant',
        content: '',
        status: 'failed',
        providerModelId,
      });
      return failedMessage.id;
    } catch {
      this.logger.error(
        `Failed to persist failed message record for chat ${chatId}`,
      );
      return undefined;
    }
  }
}
