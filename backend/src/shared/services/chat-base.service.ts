import { Injectable } from '@nestjs/common';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { AiService } from '../../ai/services/ai.service';
import { PromptBuilderService } from '../../ai/services/prompt-builder.service';
import { AesGcmService } from '../../common/crypto/aes-gcm.service';
import type {
  AddChatCharacterDto,
  UpdateChatCharacterDto,
  UpdateChatDto,
} from '../dto/chat.dto';
import type { ChatCharacter } from '../entities/chat-character.entity';
import type { Chat } from '../entities/chat.entity';
import type {
  CharacterStatus,
  ChatCharacterRole,
  ChatMode,
  DiceBiasMode,
  MessageRpgEvent,
  MessageSenderRole,
  MessageStatus,
} from '../entities/domain.types';
import type { MemorySummary } from '../entities/memory-summary.entity';
import type { Message } from '../entities/message.entity';
import { MissingApiKeyException } from '../exceptions/ai-credential.exceptions';
import { CharacterArchivedException } from '../exceptions/character.exceptions';
import {
  CharacterAlreadyInChatException,
  ChatCharacterNotFoundException,
} from '../exceptions/chat-character.exceptions';
import {
  ChatNotFoundException,
  InvalidMaxOutputTokensException,
} from '../exceptions/chat.exceptions';
import { AiCredentialRepository } from '../repositories/ai-credential.repository';
import { ChatCharacterRepository } from '../repositories/chat-character.repository';
import { ChatRepository } from '../repositories/chat.repository';
import { MemorySummaryRepository } from '../repositories/memory-summary.repository';
import { MessageRepository } from '../repositories/message.repository';
import { resolveAvatarUrl } from './avatar-url.helper';
import { CharacterService } from './character.service';

const KEEP_RECENT_MESSAGES_COUNT = 12;
const COMPACTION_MODEL_KEY = 'nemotron-3-5-lightning';
const COMPACTION_MAX_OUTPUT_TOKENS = 400;

export interface ChatCharacterSummaryView {
  chatCharacterId: string;
  characterId: string;
  name: string;
  avatarUrl: string;
  roleInChat: ChatCharacterRole;
  isActiveInScene: boolean;
}

export interface ChatCharacterDetailView {
  id: string;
  characterId: string;
  name: string;
  avatarUrl: string;
  status: CharacterStatus;
  roleInChat: ChatCharacterRole;
  isActiveInScene: boolean;
  localNotes: string | null;
}

export interface ChatInboxItemView {
  id: string;
  title: string | null;
  mode: ChatMode;
  activeProvider: AiProvider;
  activeModelKey: string;
  maxOutputTokens: number;
  diceBiasMode: DiceBiasMode;
  characters: ChatCharacterSummaryView[];
  lastActivityAt: string;
}

export interface ChatDetailView {
  id: string;
  userId: string;
  personaId: string | null;
  personaSnapshot: string | null;
  title: string | null;
  mode: ChatMode;
  activeProvider: AiProvider;
  activeModelKey: string;
  maxOutputTokens: number;
  diceBiasMode: DiceBiasMode;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
  characters: ChatCharacterDetailView[];
}

export interface MessageView {
  id: string;
  chatId: string;
  chatCharacterId: string | null;
  sequence: number;
  senderRole: MessageSenderRole;
  content: string;
  status: MessageStatus;
  providerModelId: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  estimatedCostUsd: string | null;
  rpgEvent: MessageRpgEvent | null;
  isSummarized: boolean;
  createdAt: string;
}

export interface MemorySummaryView {
  id: string;
  chatId: string;
  summaryText: string;
  startSequence: number;
  endSequence: number;
  tokenCount: number;
  createdAt: string;
}

export interface ChatUsageView {
  chatId: string;
  totalMessagesCount: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalEstimatedCostUsd: string;
  byModel: Array<{
    providerModelId: string;
    messageCount: number;
    promptTokens: number;
    completionTokens: number;
    estimatedCostUsd: string;
  }>;
}

export interface ListChatsInput {
  userId: string;
  mode?: ChatMode;
  search?: string;
  page?: number;
  limit?: number;
}

export interface ListMessagesInput {
  userId: string;
  chatId: string;
  includeInvalidated?: boolean;
  includeFailed?: boolean;
  afterSequence?: number;
  beforeSequence?: number;
  limit?: number;
}

@Injectable()
export class ChatBaseService {
  constructor(
    private readonly chatRepository: ChatRepository,
    private readonly chatCharacterRepository: ChatCharacterRepository,
    private readonly messageRepository: MessageRepository,
    private readonly memorySummaryRepository: MemorySummaryRepository,
    private readonly aiCredentialRepository: AiCredentialRepository,
    private readonly characterService: CharacterService,
    private readonly aiService: AiService,
    private readonly promptBuilderService: PromptBuilderService,
    private readonly aesGcmService: AesGcmService,
  ) {}

  async listChats(input: ListChatsInput) {
    const page = this.clampPositiveInt(input.page, 1, 10_000);
    const limit = this.clampPositiveInt(input.limit, 20, 100);

    const { items, total } = await this.chatRepository.findPaginatedByUser({
      userId: input.userId,
      mode: input.mode,
      search: input.search,
      page,
      limit,
    });

    const charactersByChatId =
      await this.chatCharacterRepository.findByChatIdsWithCharacter(
        items.map((chat) => chat.id),
      );

    return {
      items: items.map((chat) =>
        this.toInboxItemView(chat, charactersByChatId.get(chat.id) ?? []),
      ),
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async getChat(userId: string, chatId: string): Promise<ChatDetailView> {
    const chat = await this.getOwnedChat(userId, chatId);
    const linkedCharacters =
      await this.chatCharacterRepository.findByChatIdWithCharacter(chat.id);
    return this.toChatDetailView(chat, linkedCharacters);
  }

  async updateChat(
    userId: string,
    chatId: string,
    dto: UpdateChatDto,
  ): Promise<ChatDetailView> {
    const existingChat = await this.getOwnedChat(userId, chatId);
    const nextProvider = dto.activeProvider ?? existingChat.activeProvider;
    const nextModelKey = dto.activeModelKey ?? existingChat.activeModelKey;

    if (
      dto.activeProvider !== undefined ||
      dto.activeModelKey !== undefined
    ) {
      this.aiService.resolveActiveModel(nextProvider, nextModelKey);
    }

    if (dto.maxOutputTokens !== undefined && dto.maxOutputTokens < 1) {
      throw new InvalidMaxOutputTokensException();
    }

    const updatedChat = await this.chatRepository.updateSettings(
      chatId,
      userId,
      {
        ...(dto.title !== undefined
          ? { title: dto.title === null ? null : dto.title.trim() }
          : {}),
        ...(dto.activeProvider !== undefined
          ? { activeProvider: nextProvider as AiProvider }
          : {}),
        ...(dto.activeModelKey !== undefined
          ? { activeModelKey: nextModelKey }
          : {}),
        ...(dto.maxOutputTokens !== undefined
          ? { maxOutputTokens: dto.maxOutputTokens }
          : {}),
        ...(dto.diceBiasMode !== undefined
          ? { diceBiasMode: dto.diceBiasMode }
          : {}),
      },
    );

    if (!updatedChat) {
      throw new ChatNotFoundException();
    }

    const linkedCharacters =
      await this.chatCharacterRepository.findByChatIdWithCharacter(chatId);
    return this.toChatDetailView(updatedChat, linkedCharacters);
  }

  async deleteChat(userId: string, chatId: string): Promise<void> {
    const wasDeleted = await this.chatRepository.deleteOwnedById(chatId, userId);
    if (!wasDeleted) {
      throw new ChatNotFoundException();
    }
  }

  async listMessages(input: ListMessagesInput) {
    await this.getOwnedChat(input.userId, input.chatId);
    const limit = this.clampPositiveInt(input.limit, 50, 200);

    const { items, hasMore } = await this.messageRepository.findByCursor({
      chatId: input.chatId,
      includeInvalidated: input.includeInvalidated ?? false,
      includeFailed: input.includeFailed ?? false,
      afterSequence: input.afterSequence,
      beforeSequence: input.beforeSequence,
      limit,
    });

    const lastSequence =
      items.length > 0 ? items[items.length - 1].sequence : null;

    return {
      items: items.map((message) => this.toMessageView(message)),
      meta: { hasMore, lastSequence },
    };
  }

  async listMemorySummaries(
    userId: string,
    chatId: string,
  ): Promise<{ items: MemorySummaryView[] }> {
    await this.getOwnedChat(userId, chatId);
    const summaries = await this.memorySummaryRepository.findByChatId(chatId);
    return {
      items: summaries.map((summary) => this.toMemorySummaryView(summary)),
    };
  }

  async compactMemory(
    userId: string,
    chatId: string,
  ): Promise<MemorySummaryView | null> {
    const chat = await this.getOwnedChat(userId, chatId);
    const unsummarizedMessages =
      await this.messageRepository.findUnsummarizedValidMessages(chatId);

    const messagesToCompact = unsummarizedMessages.slice(
      0,
      Math.max(0, unsummarizedMessages.length - KEEP_RECENT_MESSAGES_COUNT),
    );
    if (messagesToCompact.length === 0) {
      return null;
    }

    const { provider, providerModelId, decryptedApiKey } =
      await this.resolveCompactionTarget(userId, chat);
    const transcriptText = messagesToCompact
      .map((message) => `${message.senderRole}: ${message.content}`)
      .join('\n');

    const completion = await this.aiService.completeText({
      provider,
      providerModelId,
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
    const createdSummary = await this.memorySummaryRepository.createSummary({
      chatId,
      summaryText,
      startSequence: messagesToCompact[0].sequence,
      endSequence: messagesToCompact[messagesToCompact.length - 1].sequence,
      tokenCount: this.promptBuilderService.estimateTokenCount(summaryText),
    });

    await this.messageRepository.markAsSummarized(
      messagesToCompact.map((message) => message.id),
    );

    return this.toMemorySummaryView(createdSummary);
  }

  async getChatUsage(userId: string, chatId: string): Promise<ChatUsageView> {
    await this.getOwnedChat(userId, chatId);
    const [totals, byModelRows] = await Promise.all([
      this.messageRepository.getUsageTotals(chatId),
      this.messageRepository.getUsageByModel(chatId),
    ]);

    return {
      chatId,
      totalMessagesCount: Number(totals.totalMessagesCount),
      totalPromptTokens: Number(totals.totalPromptTokens),
      totalCompletionTokens: Number(totals.totalCompletionTokens),
      totalEstimatedCostUsd: Number(totals.totalEstimatedCostUsd).toFixed(8),
      byModel: byModelRows.map((row) => ({
        providerModelId: row.providerModelId,
        messageCount: Number(row.messageCount),
        promptTokens: Number(row.promptTokens),
        completionTokens: Number(row.completionTokens),
        estimatedCostUsd: Number(row.estimatedCostUsd).toFixed(8),
      })),
    };
  }

  async listChatCharacters(
    userId: string,
    chatId: string,
  ): Promise<{ items: ChatCharacterDetailView[] }> {
    await this.getOwnedChat(userId, chatId);
    const linkedCharacters =
      await this.chatCharacterRepository.findByChatIdWithCharacter(chatId);
    return {
      items: linkedCharacters.map((link) => this.toCharacterDetailView(link)),
    };
  }

  async addChatCharacter(
    userId: string,
    chatId: string,
    dto: AddChatCharacterDto,
  ): Promise<ChatCharacterDetailView> {
    await this.getOwnedChat(userId, chatId);
    const character = await this.characterService.getReadableCharacter(
      userId,
      dto.characterId,
    );
    if (character.status === 'archived') {
      throw new CharacterArchivedException();
    }

    const existingLink =
      await this.chatCharacterRepository.findByChatAndCharacter(
        chatId,
        dto.characterId,
      );
    if (existingLink) {
      throw new CharacterAlreadyInChatException();
    }

    const createdLink = await this.chatCharacterRepository.addCharacter({
      chatId,
      characterId: dto.characterId,
      roleInChat: dto.roleInChat ?? 'primary',
      isActiveInScene: dto.isActiveInScene ?? true,
      localNotes: dto.localNotes?.trim() ?? null,
    });

    return this.toCharacterDetailView(createdLink);
  }

  async updateChatCharacter(
    userId: string,
    chatId: string,
    chatCharacterId: string,
    dto: UpdateChatCharacterDto,
  ): Promise<ChatCharacterDetailView> {
    await this.getOwnedChat(userId, chatId);
    const updatedLink = await this.chatCharacterRepository.updateCharacter(
      chatCharacterId,
      chatId,
      {
        ...(dto.roleInChat !== undefined ? { roleInChat: dto.roleInChat } : {}),
        ...(dto.isActiveInScene !== undefined
          ? { isActiveInScene: dto.isActiveInScene }
          : {}),
        ...(dto.localNotes !== undefined
          ? {
              localNotes:
                dto.localNotes === null ? null : dto.localNotes.trim(),
            }
          : {}),
      },
    );
    if (!updatedLink) {
      throw new ChatCharacterNotFoundException();
    }

    return this.toCharacterDetailView(updatedLink);
  }

  async removeChatCharacter(
    userId: string,
    chatId: string,
    chatCharacterId: string,
  ): Promise<void> {
    await this.getOwnedChat(userId, chatId);
    const wasRemoved = await this.chatCharacterRepository.removeFromChat(
      chatCharacterId,
      chatId,
    );
    if (!wasRemoved) {
      throw new ChatCharacterNotFoundException();
    }
  }

  async getOwnedChat(userId: string, chatId: string): Promise<Chat> {
    const chat = await this.chatRepository.findOwnedById(chatId, userId);
    if (!chat) {
      throw new ChatNotFoundException();
    }
    return chat;
  }

  private async resolveCompactionTarget(
    userId: string,
    chat: Chat,
  ): Promise<{
    provider: AiProvider;
    providerModelId: string;
    decryptedApiKey: string | undefined;
  }> {
    const targetProvider = chat.activeProvider;
    const preferredModelKey =
      targetProvider === 'openrouter'
        ? COMPACTION_MODEL_KEY
        : chat.activeModelKey;
    const modelEntry = this.aiService.resolveActiveModel(
      targetProvider,
      preferredModelKey,
    );

    if (!modelEntry.requiresApiKey) {
      return {
        provider: targetProvider,
        providerModelId: modelEntry.providerModelId,
        decryptedApiKey: undefined,
      };
    }

    const credential =
      await this.aiCredentialRepository.findByUserAndProviderWithSecret(
        userId,
        targetProvider,
      );
    if (!credential || !credential.isActive || !credential.encryptedApiKey) {
      throw new MissingApiKeyException();
    }

    return {
      provider: targetProvider,
      providerModelId: modelEntry.providerModelId,
      decryptedApiKey: this.aesGcmService.decryptSecret(
        credential.encryptedApiKey,
      ),
    };
  }

  private clampPositiveInt(
    rawValue: number | undefined,
    defaultValue: number,
    maxValue: number,
  ): number {
    if (!rawValue || !Number.isInteger(rawValue) || rawValue < 1) {
      return defaultValue;
    }
    return Math.min(rawValue, maxValue);
  }

  private toInboxItemView(
    chat: Chat,
    linkedCharacters: ChatCharacter[],
  ): ChatInboxItemView {
    return {
      id: chat.id,
      title: chat.title,
      mode: chat.mode,
      activeProvider: chat.activeProvider,
      activeModelKey: chat.activeModelKey,
      maxOutputTokens: chat.maxOutputTokens,
      diceBiasMode: chat.diceBiasMode,
      characters: linkedCharacters.map((link) => ({
        chatCharacterId: link.id,
        characterId: link.characterId,
        name: link.character.name,
        avatarUrl: resolveAvatarUrl(
          link.character.avatarSource,
          link.character.avatarReference,
        ),
        roleInChat: link.roleInChat,
        isActiveInScene: link.isActiveInScene,
      })),
      lastActivityAt: chat.lastActivityAt.toISOString(),
    };
  }

  private toChatDetailView(
    chat: Chat,
    linkedCharacters: ChatCharacter[],
  ): ChatDetailView {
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
      characters: linkedCharacters.map((link) =>
        this.toCharacterDetailView(link),
      ),
    };
  }

  private toCharacterDetailView(link: ChatCharacter): ChatCharacterDetailView {
    return {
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
    };
  }

  private toMessageView(message: Message): MessageView {
    return {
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
    };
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
