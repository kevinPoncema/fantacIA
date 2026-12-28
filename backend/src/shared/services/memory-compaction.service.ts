import { Injectable, Logger } from '@nestjs/common';
import { ProviderErrorException } from '../../ai/exceptions/ai-provider.exceptions';
import { AiService } from '../../ai/services/ai.service';
import { PromptBuilderService } from '../../ai/services/prompt-builder.service';
import type { Chat } from '../entities/chat.entity';
import type { MemorySummary } from '../entities/memory-summary.entity';
import type { Message } from '../entities/message.entity';
import {
  ChatNotFoundException,
  EmptyMemoryDigestSourceException,
  GenerationInProgressException,
} from '../exceptions/chat.exceptions';
import { ChatRepository } from '../repositories/chat.repository';
import { MemorySummaryRepository } from '../repositories/memory-summary.repository';
import { MessageRepository } from '../repositories/message.repository';
import { AiCredentialResolverService } from './ai-credential-resolver.service';
import type { MemorySummaryView } from './chat-base.service';
import { ChatGenerationLockService } from './chat-generation-lock.service';

const KEEP_RECENT_MESSAGES_COUNT = 12;
const AUTO_COMPACT_TRIGGER_MESSAGES_COUNT = 28;
const COMPACTION_MAX_OUTPUT_TOKENS = 400;
const DIGEST_MAX_OUTPUT_TOKENS = 1200;
const OPENROUTER_COMPACTION_TIMEOUT_MS = 30_000;
const OLLAMA_COMPACTION_TIMEOUT_MS = 45_000;

export interface MemoryDigestView {
  summaryText: string;
  sourceSummaryCount: number;
  sourceMessageCount: number;
}

@Injectable()
export class MemoryCompactionService {
  private readonly logger = new Logger(MemoryCompactionService.name);
  private readonly backgroundCompactingChatIds = new Set<string>();

  constructor(
    private readonly chatRepository: ChatRepository,
    private readonly messageRepository: MessageRepository,
    private readonly memorySummaryRepository: MemorySummaryRepository,
    private readonly generationLockService: ChatGenerationLockService,
    private readonly aiCredentialResolverService: AiCredentialResolverService,
    private readonly aiService: AiService,
    private readonly promptBuilderService: PromptBuilderService,
  ) {}

  async compactMemory(
    userId: string,
    chatId: string,
  ): Promise<MemorySummaryView | null> {
    const chat = await this.getOwnedChat(userId, chatId);
    if (this.backgroundCompactingChatIds.has(chatId)) {
      throw new GenerationInProgressException();
    }
    this.generationLockService.acquireLock(chatId);

    try {
      const messagesToCompact = await this.loadMessagesToCompact(chatId, 1);
      if (messagesToCompact.length === 0) {
        return null;
      }

      const createdSummary = await this.summarizeAndPersistMessages(
        userId,
        chat,
        messagesToCompact,
      );
      return this.toMemorySummaryView(createdSummary);
    } finally {
      this.generationLockService.releaseLock(chatId);
    }
  }

  async generateMemoryDigest(
    userId: string,
    chatId: string,
  ): Promise<MemoryDigestView> {
    const chat = await this.getOwnedChat(userId, chatId);
    const [existingSummaries, unsummarizedMessages] = await Promise.all([
      this.memorySummaryRepository.findByChatId(chatId),
      this.messageRepository.findUnsummarizedValidMessages(chatId),
    ]);

    if (existingSummaries.length === 0 && unsummarizedMessages.length === 0) {
      throw new EmptyMemoryDigestSourceException();
    }

    const digestSourceText = this.buildDigestSourceText(
      existingSummaries,
      unsummarizedMessages,
    );
    const summaryText = await this.requestDigestSummary(chat, userId, digestSourceText);

    return {
      summaryText,
      sourceSummaryCount: existingSummaries.length,
      sourceMessageCount: unsummarizedMessages.length,
    };
  }

  scheduleAutoCompactionIfNeeded(userId: string, chatId: string): void {
    if (
      this.backgroundCompactingChatIds.has(chatId) ||
      this.generationLockService.isLocked(chatId)
    ) {
      return;
    }

    this.backgroundCompactingChatIds.add(chatId);
    void this.runBackgroundAutoCompaction(userId, chatId).finally(() => {
      this.backgroundCompactingChatIds.delete(chatId);
    });
  }

  private async runBackgroundAutoCompaction(
    userId: string,
    chatId: string,
  ): Promise<void> {
    try {
      const chat = await this.chatRepository.findOwnedById(chatId, userId);
      if (!chat) {
        return;
      }

      const minCompactableMessages =
        AUTO_COMPACT_TRIGGER_MESSAGES_COUNT - KEEP_RECENT_MESSAGES_COUNT;
      const messagesToCompact = await this.loadMessagesToCompact(
        chatId,
        minCompactableMessages,
      );
      if (messagesToCompact.length === 0) {
        return;
      }

      await this.summarizeAndPersistMessages(
        userId,
        chat,
        messagesToCompact,
      );
      this.logger.log(
        `Auto-compacted ${messagesToCompact.length} messages in background for chat ${chatId}`,
      );
    } catch {
      // Fallos de compactación automática en segundo plano nunca deben interrumpir ni dañar la conversación.
      this.logger.warn(
        `Background auto-compaction skipped after failure for chat ${chatId}`,
      );
    }
  }

  private async loadMessagesToCompact(
    chatId: string,
    minimumBatchSize: number,
  ): Promise<Message[]> {
    const unsummarizedMessages =
      await this.messageRepository.findUnsummarizedValidMessages(chatId);
    const messagesToCompact = unsummarizedMessages.slice(
      0,
      Math.max(0, unsummarizedMessages.length - KEEP_RECENT_MESSAGES_COUNT),
    );
    return messagesToCompact.length >= minimumBatchSize ? messagesToCompact : [];
  }

  private async summarizeAndPersistMessages(
    userId: string,
    chat: Chat,
    messagesToCompact: Message[],
  ): Promise<MemorySummary> {
    const modelEntry = this.aiService.resolveInternalTaskModel(
      chat.activeProvider,
      chat.activeModelKey,
    );
    const decryptedApiKey =
      await this.aiCredentialResolverService.resolveDecryptedApiKey(
        userId,
        chat.activeProvider,
        modelEntry.requiresApiKey,
      );

    this.logger.log(
      `Compacting ${messagesToCompact.length} messages for chat ${chat.id} via ${chat.activeProvider}/${modelEntry.modelKey}`,
    );

    const transcriptText = messagesToCompact
      .map((message) => `${message.senderRole}: ${message.content}`)
      .join('\n');
    const timeoutMs =
      chat.activeProvider === 'ollama'
        ? OLLAMA_COMPACTION_TIMEOUT_MS
        : OPENROUTER_COMPACTION_TIMEOUT_MS;

    const completion = await this.aiService.completeText({
      provider: chat.activeProvider,
      providerModelId: modelEntry.providerModelId,
      decryptedApiKey,
      maxOutputTokens: COMPACTION_MAX_OUTPUT_TOKENS,
      abortSignal: AbortSignal.timeout(timeoutMs),
      messages: [
        {
          role: 'system',
          content:
            'Resume de forma concisa en español los hechos, decisiones y cambios clave del siguiente fragmento de conversación. No inventes datos.',
        },
        { role: 'user', content: transcriptText },
      ],
    });

    const summaryText = completion.content.trim();
    if (summaryText.length === 0) {
      throw new ProviderErrorException(
        'AI provider returned an empty compaction summary',
      );
    }

    return this.memorySummaryRepository.createSummaryAndMarkMessages(
      {
        chatId: chat.id,
        summaryText,
        startSequence: messagesToCompact[0].sequence,
        endSequence: messagesToCompact[messagesToCompact.length - 1].sequence,
        tokenCount: this.promptBuilderService.estimateTokenCount(summaryText),
      },
      messagesToCompact.map((message) => message.id),
    );
  }

  private buildDigestSourceText(
    existingSummaries: MemorySummary[],
    unsummarizedMessages: Message[],
  ): string {
    const sections: string[] = [];
    if (existingSummaries.length > 0) {
      const summaryLines = existingSummaries.map(
        (summary) => `- ${summary.summaryText.trim()}`,
      );
      sections.push(`Resúmenes previos:\n${summaryLines.join('\n')}`);
    }
    if (unsummarizedMessages.length > 0) {
      const messageLines = unsummarizedMessages.map(
        (message) => `${message.senderRole}: ${message.content}`,
      );
      sections.push(`Mensajes recientes sin resumir:\n${messageLines.join('\n')}`);
    }
    return sections.join('\n\n');
  }

  private async requestDigestSummary(
    chat: Chat,
    userId: string,
    digestSourceText: string,
  ): Promise<string> {
    const modelEntry = this.aiService.resolveInternalTaskModel(
      chat.activeProvider,
      chat.activeModelKey,
    );
    const decryptedApiKey =
      await this.aiCredentialResolverService.resolveDecryptedApiKey(
        userId,
        chat.activeProvider,
        modelEntry.requiresApiKey,
      );

    this.logger.log(
      `Generating master memory digest for chat ${chat.id} via ${chat.activeProvider}/${modelEntry.modelKey}`,
    );

    const timeoutMs =
      chat.activeProvider === 'ollama'
        ? OLLAMA_COMPACTION_TIMEOUT_MS
        : OPENROUTER_COMPACTION_TIMEOUT_MS;

    const completion = await this.aiService.completeText({
      provider: chat.activeProvider,
      providerModelId: modelEntry.providerModelId,
      decryptedApiKey,
      maxOutputTokens: DIGEST_MAX_OUTPUT_TOKENS,
      abortSignal: AbortSignal.timeout(timeoutMs),
      messages: [
        {
          role: 'system',
          content:
            'Consolida todo el historial en un resumen maestro en español para continuar la historia en un chat nuevo. Preserva únicamente hechos confirmados: trama principal, relaciones entre personajes, promesas o acuerdos, decisiones importantes, objetos/cambios clave y la situación exacta actual. Organízalo en viñetas breves y claras. No inventes datos.',
        },
        { role: 'user', content: digestSourceText },
      ],
    });

    const summaryText = completion.content.trim();
    if (summaryText.length === 0) {
      throw new ProviderErrorException(
        'AI provider returned an empty memory digest summary',
      );
    }
    return summaryText;
  }

  private async getOwnedChat(userId: string, chatId: string): Promise<Chat> {
    const chat = await this.chatRepository.findOwnedById(chatId, userId);
    if (!chat) {
      throw new ChatNotFoundException();
    }
    return chat;
  }

  private toMemorySummaryView(summary: MemorySummary): MemorySummaryView {
    return {
      id: summary.id,
      chatId: summary.chatId,
      summaryText: summary.summaryText,
      startSequence: summary.startSequence,
      endSequence: summary.endSequence,
      tokenCount: summary.tokenCount,
      createdAt: summary.createdAt.toISOString(),
    };
  }
}
