import { Injectable, Logger } from '@nestjs/common';
import { ProviderErrorException } from '../../ai/exceptions/ai-provider.exceptions';
import { AiService } from '../../ai/services/ai.service';
import { PromptBuilderService } from '../../ai/services/prompt-builder.service';
import type { Chat } from '../entities/chat.entity';
import type { MemorySummary } from '../entities/memory-summary.entity';
import { ChatNotFoundException } from '../exceptions/chat.exceptions';
import { ChatRepository } from '../repositories/chat.repository';
import { MemorySummaryRepository } from '../repositories/memory-summary.repository';
import { MessageRepository } from '../repositories/message.repository';
import { AiCredentialResolverService } from './ai-credential-resolver.service';
import type { MemorySummaryView } from './chat-base.service';
import { ChatGenerationLockService } from './chat-generation-lock.service';

const KEEP_RECENT_MESSAGES_COUNT = 12;
const COMPACTION_MAX_OUTPUT_TOKENS = 400;

@Injectable()
export class MemoryCompactionService {
  private readonly logger = new Logger(MemoryCompactionService.name);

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
    this.generationLockService.acquireLock(chatId);

    try {
      const unsummarizedMessages =
        await this.messageRepository.findUnsummarizedValidMessages(chatId);
      const messagesToCompact = unsummarizedMessages.slice(
        0,
        Math.max(0, unsummarizedMessages.length - KEEP_RECENT_MESSAGES_COUNT),
      );

      if (messagesToCompact.length === 0) {
        return null;
      }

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
        `Compacting ${messagesToCompact.length} messages for chat ${chatId} via ${chat.activeProvider}/${modelEntry.modelKey}`,
      );

      const transcriptText = messagesToCompact
        .map((message) => `${message.senderRole}: ${message.content}`)
        .join('\n');

      const completion = await this.aiService.completeText({
        provider: chat.activeProvider,
        providerModelId: modelEntry.providerModelId,
        decryptedApiKey,
        maxOutputTokens: COMPACTION_MAX_OUTPUT_TOKENS,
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

      const createdSummary =
        await this.memorySummaryRepository.createSummaryAndMarkMessages(
          {
            chatId,
            summaryText,
            startSequence: messagesToCompact[0].sequence,
            endSequence: messagesToCompact[messagesToCompact.length - 1].sequence,
            tokenCount: this.promptBuilderService.estimateTokenCount(summaryText),
          },
          messagesToCompact.map((message) => message.id),
        );

      return this.toMemorySummaryView(createdSummary);
    } finally {
      this.generationLockService.releaseLock(chatId);
    }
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
