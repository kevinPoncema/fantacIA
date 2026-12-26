import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { Chat } from '../entities/chat.entity';
import type { ChatMode, DiceBiasMode } from '../entities/domain.types';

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

@Injectable()
export class ChatRepository {
  constructor(
    @InjectRepository(Chat)
    private readonly ormRepository: Repository<Chat>,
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
      queryBuilder.andWhere('LOWER(COALESCE(chat.title, \'\')) LIKE :pattern', {
        pattern: `%${trimmedSearch.toLowerCase()}%`,
      });
    }

    const offset = (query.page - 1) * query.limit;
    const [items, total] = await queryBuilder
      .skip(offset)
      .take(query.limit)
      .getManyAndCount();

    return { items, total };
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
