import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { MessageStatus } from '../entities/domain.types';
import { Message } from '../entities/message.entity';

export interface FindMessagesCursorQuery {
  chatId: string;
  includeInvalidated: boolean;
  includeFailed: boolean;
  afterSequence?: number;
  beforeSequence?: number;
  limit: number;
}

export interface UsageByModelAggregate {
  providerModelId: string;
  messageCount: string;
  promptTokens: string;
  completionTokens: string;
  estimatedCostUsd: string;
}

export interface ChatUsageTotalsAggregate {
  totalMessagesCount: string;
  totalPromptTokens: string;
  totalCompletionTokens: string;
  totalEstimatedCostUsd: string;
}

@Injectable()
export class MessageRepository {
  constructor(
    @InjectRepository(Message)
    private readonly ormRepository: Repository<Message>,
  ) {}

  async findByCursor(
    query: FindMessagesCursorQuery,
  ): Promise<{ items: Message[]; hasMore: boolean }> {
    const allowedStatuses = this.resolveAllowedStatuses(
      query.includeInvalidated,
      query.includeFailed,
    );

    const queryBuilder = this.ormRepository
      .createQueryBuilder('message')
      .where('message.chatId = :chatId', { chatId: query.chatId })
      .andWhere('message.status IN (:...allowedStatuses)', { allowedStatuses });

    if (query.afterSequence !== undefined) {
      queryBuilder.andWhere('message.sequence > :afterSequence', {
        afterSequence: query.afterSequence,
      });
    }

    if (query.beforeSequence !== undefined) {
      queryBuilder.andWhere('message.sequence < :beforeSequence', {
        beforeSequence: query.beforeSequence,
      });
    }

    const fetchedMessages = await queryBuilder
      .orderBy('message.sequence', 'ASC')
      .take(query.limit + 1)
      .getMany();

    const hasMore = fetchedMessages.length > query.limit;
    const items = hasMore
      ? fetchedMessages.slice(0, query.limit)
      : fetchedMessages;

    return { items, hasMore };
  }

  findUnsummarizedValidMessages(chatId: string): Promise<Message[]> {
    return this.ormRepository.find({
      where: {
        chatId,
        status: In(['valid', 'incomplete']),
        isSummarized: false,
      },
      order: { sequence: 'ASC' },
    });
  }

  async markAsSummarized(messageIds: string[]): Promise<void> {
    if (messageIds.length === 0) {
      return;
    }
    await this.ormRepository.update(
      { id: In(messageIds) },
      { isSummarized: true },
    );
  }

  async getUsageTotals(chatId: string): Promise<ChatUsageTotalsAggregate> {
    const rawResult = await this.ormRepository
      .createQueryBuilder('message')
      .select('COUNT(message.id)', 'totalMessagesCount')
      .addSelect('COALESCE(SUM(message.promptTokens), 0)', 'totalPromptTokens')
      .addSelect(
        'COALESCE(SUM(message.completionTokens), 0)',
        'totalCompletionTokens',
      )
      .addSelect(
        'COALESCE(SUM(message.estimatedCostUsd), 0)',
        'totalEstimatedCostUsd',
      )
      .where('message.chatId = :chatId', { chatId })
      .andWhere('message.status IN (:...statuses)', {
        statuses: ['valid', 'incomplete'],
      })
      .getRawOne<ChatUsageTotalsAggregate>();

    return (
      rawResult ?? {
        totalMessagesCount: '0',
        totalPromptTokens: '0',
        totalCompletionTokens: '0',
        totalEstimatedCostUsd: '0',
      }
    );
  }

  getUsageByModel(chatId: string): Promise<UsageByModelAggregate[]> {
    return this.ormRepository
      .createQueryBuilder('message')
      .select('message.providerModelId', 'providerModelId')
      .addSelect('COUNT(message.id)', 'messageCount')
      .addSelect('COALESCE(SUM(message.promptTokens), 0)', 'promptTokens')
      .addSelect(
        'COALESCE(SUM(message.completionTokens), 0)',
        'completionTokens',
      )
      .addSelect(
        'COALESCE(SUM(message.estimatedCostUsd), 0)',
        'estimatedCostUsd',
      )
      .where('message.chatId = :chatId', { chatId })
      .andWhere('message.providerModelId IS NOT NULL')
      .andWhere('message.status IN (:...statuses)', {
        statuses: ['valid', 'incomplete'],
      })
      .groupBy('message.providerModelId')
      .orderBy('SUM(message.estimatedCostUsd)', 'DESC')
      .getRawMany<UsageByModelAggregate>();
  }

  private resolveAllowedStatuses(
    includeInvalidated: boolean,
    includeFailed: boolean,
  ): MessageStatus[] {
    return [
      'valid',
      'incomplete',
      ...(includeInvalidated ? (['invalidated'] as const) : []),
      ...(includeFailed ? (['failed'] as const) : []),
    ];
  }
}
