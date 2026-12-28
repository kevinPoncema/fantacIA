import { Injectable } from '@nestjs/common';
import {
  buildAccentInsensitiveSqlExpression,
  normalizeSearchPattern,
} from './search-normalize.helper';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { ChatCharacter } from '../entities/chat-character.entity';
import { Chat } from '../entities/chat.entity';
import type {
  ChatCharacterRole,
  ChatMode,
  DiceBiasMode,
} from '../entities/domain.types';
import { MemorySummary } from '../entities/memory-summary.entity';
import { Message } from '../entities/message.entity';

export interface FindChatsQuery {
  userId: string;
  mode?: ChatMode;
  search?: string;
  page: number;
  limit: number;
}

export interface UpdateChatSettingsInput {
  title?: string | null;
  activeProvider?: AiProvider;
  activeModelKey?: string;
  maxOutputTokens?: number;
  diceBiasMode?: DiceBiasMode;
}

export interface CreateChatParticipantInput {
  characterId: string;
  roleInChat: ChatCharacterRole;
  isActiveInScene: boolean;
  localNotes: string | null;
}

export interface InitialMemorySummaryInput {
  summaryText: string;
  tokenCount: number;
}

export interface CreateChatWithParticipantsInput {
  userId: string;
  personaId: string | null;
  personaSnapshot: string | null;
  title: string | null;
  mode: ChatMode;
  activeProvider: AiProvider;
  activeModelKey: string;
  maxOutputTokens: number;
  diceBiasMode: DiceBiasMode;
  participants: CreateChatParticipantInput[];
  welcomeMessageContent: string | null;
  initialMemorySummary?: InitialMemorySummaryInput;
}

export interface CreatedChatBundle {
  chat: Chat;
  chatCharacters: ChatCharacter[];
  initialMessages: Message[];
}

@Injectable()
export class ChatRepository {
  constructor(
    @InjectRepository(Chat)
    private readonly ormRepository: Repository<Chat>,
    private readonly dataSource: DataSource,
  ) {}

  findOwnedById(chatId: string, userId: string): Promise<Chat | null> {
    return this.ormRepository.findOne({
      where: { id: chatId, userId },
    });
  }

  async findPaginatedByUser(
    query: FindChatsQuery,
  ): Promise<{ items: Chat[]; total: number }> {
    const queryBuilder = this.ormRepository
      .createQueryBuilder('chat')
      .where('chat.userId = :userId', { userId: query.userId })
      .orderBy('chat.lastActivityAt', 'DESC');

    if (query.mode) {
      queryBuilder.andWhere('chat.mode = :mode', { mode: query.mode });
    }

    const trimmedSearch = query.search?.trim();
    if (trimmedSearch) {
      const titleExpr = buildAccentInsensitiveSqlExpression(
        "COALESCE(chat.title, '')",
      );
      const characterNameExpr = buildAccentInsensitiveSqlExpression(
        'linkedCharacter.name',
      );
      queryBuilder.andWhere(
        `(${titleExpr} LIKE :pattern OR EXISTS (
          SELECT 1
          FROM chat_characters chatCharacterLink
          INNER JOIN characters linkedCharacter
            ON linkedCharacter.id = chatCharacterLink.character_id
          WHERE chatCharacterLink.chat_id = chat.id
            AND ${characterNameExpr} LIKE :pattern
        ))`,
        {
          pattern: normalizeSearchPattern(trimmedSearch),
        },
      );
    }

    const offset = (query.page - 1) * query.limit;
    const [items, total] = await queryBuilder
      .skip(offset)
      .take(query.limit)
      .getManyAndCount();

    return { items, total };
  }

  async createChatWithParticipants(
    input: CreateChatWithParticipantsInput,
  ): Promise<CreatedChatBundle> {
    return this.dataSource.transaction(async (entityManager) => {
      const chatEntity = entityManager.create(Chat, {
        userId: input.userId,
        personaId: input.personaId,
        personaSnapshot: input.personaSnapshot,
        title: input.title,
        mode: input.mode,
        activeProvider: input.activeProvider,
        activeModelKey: input.activeModelKey,
        maxOutputTokens: input.maxOutputTokens,
        diceBiasMode: input.diceBiasMode,
        lastActivityAt: new Date(),
      });
      const savedChat = await entityManager.save(Chat, chatEntity);

      const participantEntities = input.participants.map((participant) =>
        entityManager.create(ChatCharacter, {
          chatId: savedChat.id,
          characterId: participant.characterId,
          roleInChat: participant.roleInChat,
          isActiveInScene: participant.isActiveInScene,
          localNotes: participant.localNotes,
        }),
      );
      const savedParticipants = await entityManager.save(
        ChatCharacter,
        participantEntities,
      );

      const initialMessages: Message[] = [];
      if (input.welcomeMessageContent !== null) {
        const welcomeSpeaker = savedParticipants[0] ?? null;
        const welcomeEntity = entityManager.create(Message, {
          chatId: savedChat.id,
          chatCharacterId: welcomeSpeaker ? welcomeSpeaker.id : null,
          sequence: 1,
          senderRole: 'assistant',
          content: input.welcomeMessageContent,
          status: 'valid',
          providerModelId: null,
          promptTokens: null,
          completionTokens: null,
          estimatedCostUsd: null,
          rpgEvent: null,
          isSummarized: false,
        });
        initialMessages.push(await entityManager.save(Message, welcomeEntity));
      }

      if (input.initialMemorySummary) {
        // La restricción chk_memory_summaries_start_sequence exige secuencia inicial >= 1.
        const initialSummaryEntity = entityManager.create(MemorySummary, {
          chatId: savedChat.id,
          summaryText: input.initialMemorySummary.summaryText,
          startSequence: 1,
          endSequence: 1,
          tokenCount: input.initialMemorySummary.tokenCount,
        });
        await entityManager.save(MemorySummary, initialSummaryEntity);
      }

      const loadedParticipants = await entityManager.find(ChatCharacter, {
        where: { chatId: savedChat.id },
        relations: { character: true },
        order: { roleInChat: 'ASC' },
      });

      return {
        chat: savedChat,
        chatCharacters: loadedParticipants,
        initialMessages,
      };
    });
  }

  async updateSettings(
    chatId: string,
    userId: string,
    input: UpdateChatSettingsInput,
  ): Promise<Chat | null> {
    const updateFields: Partial<Chat> = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.activeProvider !== undefined
        ? { activeProvider: input.activeProvider }
        : {}),
      ...(input.activeModelKey !== undefined
        ? { activeModelKey: input.activeModelKey }
        : {}),
      ...(input.maxOutputTokens !== undefined
        ? { maxOutputTokens: input.maxOutputTokens }
        : {}),
      ...(input.diceBiasMode !== undefined
        ? { diceBiasMode: input.diceBiasMode }
        : {}),
    };

    if (Object.keys(updateFields).length > 0) {
      await this.ormRepository.update({ id: chatId, userId }, updateFields);
    }

    return this.findOwnedById(chatId, userId);
  }

  async touchLastActivity(chatId: string): Promise<void> {
    await this.ormRepository.update(
      { id: chatId },
      { lastActivityAt: new Date() },
    );
  }

  async deleteOwnedById(chatId: string, userId: string): Promise<boolean> {
    const deleteResult = await this.ormRepository.delete({
      id: chatId,
      userId,
    });
    return (deleteResult.affected ?? 0) > 0;
  }
}
