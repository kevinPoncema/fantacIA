import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, MoreThanOrEqual, Repository } from 'typeorm';
import { Chat } from '../entities/chat.entity';
import type {
  MessageRpgEvent,
  MessageSenderRole,
  MessageStatus,
} from '../entities/domain.types';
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

export interface InsertMessageInput {
  chatId: string;
  chatCharacterId?: string | null;
  senderRole: MessageSenderRole;
  content: string;
  status: MessageStatus;
  providerModelId?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  estimatedCostUsd?: string | null;
  rpgEvent?: MessageRpgEvent | null;
}

export interface AppendContinuedMessageInput {
  appendedContent: string;
  status: 'valid' | 'incomplete';
  providerModelId: string;
  promptTokens: number | null;
  completionTokens: number | null;
  estimatedCostUsd: string | null;
}

const DEFAULT_MAX_CONTEXT_MESSAGES = 40;

@Injectable()
export class MessageRepository {
  constructor(
    @InjectRepository(Message)
    private readonly ormRepository: Repository<Message>,
    private readonly dataSource: DataSource,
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

    // Sin afterSequence se cargan siempre los mensajes más recientes hacia atrás (y se invierten a orden cronológico).
    const isBackwardCursor = query.afterSequence === undefined;

    const fetchedMessages = await queryBuilder
      .orderBy('message.sequence', isBackwardCursor ? 'DESC' : 'ASC')
      .take(query.limit + 1)
      .getMany();

    const hasMore = fetchedMessages.length > query.limit;
    const slicedItems = hasMore
      ? fetchedMessages.slice(0, query.limit)
      : fetchedMessages;
    const items = isBackwardCursor ? slicedItems.reverse() : slicedItems;

    return { items, hasMore };
  }

  async findContextMessages(
    chatId: string,
    maxRecentMessages: number = DEFAULT_MAX_CONTEXT_MESSAGES,
  ): Promise<Message[]> {
    // Acota la ventana reciente al último bloque de turnos sin compactar para evitar crecimiento ilimitado del prompt.
    const latestMessagesDesc = await this.ormRepository.find({
      where: {
        chatId,
        status: In(['valid', 'incomplete']),
        isSummarized: false,
      },
      order: { sequence: 'DESC' },
      take: maxRecentMessages,
    });
    return latestMessagesDesc.reverse();
  }

  findLatestNonInvalidatedMessage(chatId: string): Promise<Message | null> {
    return this.ormRepository.findOne({
      where: {
        chatId,
        status: In(['valid', 'incomplete']),
      },
      order: { sequence: 'DESC' },
    });
  }

  findLatestValidUserMessage(chatId: string): Promise<Message | null> {
    return this.ormRepository.findOne({
      where: {
        chatId,
        senderRole: 'user',
        status: 'valid',
      },
      order: { sequence: 'DESC' },
    });
  }

  findNonInvalidatedFromSequence(
    chatId: string,
    fromSequence: number,
  ): Promise<Message[]> {
    return this.ormRepository.find({
      where: {
        chatId,
        sequence: MoreThanOrEqual(fromSequence),
        status: In(['valid', 'incomplete', 'failed']),
      },
      order: { sequence: 'ASC' },
    });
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

  async insertNextMessage(input: InsertMessageInput): Promise<Message> {
    return this.dataSource.transaction(async (entityManager) =>
      this.insertWithLockedSequence(entityManager, input),
    );
  }

  async invalidateMessagesByIds(messageIds: string[]): Promise<void> {
    if (messageIds.length === 0) {
      return;
    }
    await this.ormRepository.update(
      { id: In(messageIds) },
      { status: 'invalidated' },
    );
  }

  async invalidateAndReplaceLastUserTurn(
    chatId: string,
    displacedMessageIds: string[],
    newContent: string,
  ): Promise<Message> {
    return this.dataSource.transaction(async (entityManager) => {
      if (displacedMessageIds.length > 0) {
        await entityManager.update(
          Message,
          { id: In(displacedMessageIds) },
          { status: 'invalidated' },
        );
      }

      return this.insertWithLockedSequence(entityManager, {
        chatId,
        senderRole: 'user',
        content: newContent,
        status: 'valid',
      });
    });
  }

  async appendContinuedMessage(
    existingMessage: Message,
    input: AppendContinuedMessageInput,
  ): Promise<Message> {
    const mergedContent = `${existingMessage.content}${input.appendedContent}`;
    const mergedPromptTokens = this.sumNullableIntegers(
      existingMessage.promptTokens,
      input.promptTokens,
    );
    const mergedCompletionTokens = this.sumNullableIntegers(
      existingMessage.completionTokens,
      input.completionTokens,
    );
    const mergedCostUsd = this.sumNullableCosts(
      existingMessage.estimatedCostUsd,
      input.estimatedCostUsd,
    );

    return this.dataSource.transaction(async (entityManager) => {
      await entityManager.update(
        Message,
        { id: existingMessage.id },
        {
          content: mergedContent,
          status: input.status,
          providerModelId: input.providerModelId,
          promptTokens: mergedPromptTokens,
          completionTokens: mergedCompletionTokens,
          estimatedCostUsd: mergedCostUsd,
        },
      );

      await entityManager.update(
        Chat,
        { id: existingMessage.chatId },
        { lastActivityAt: new Date() },
      );

      return (await entityManager.findOne(Message, {
        where: { id: existingMessage.id },
      })) as Message;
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
      .orderBy('COALESCE(SUM(message.estimatedCostUsd), 0)', 'DESC')
      .getRawMany<UsageByModelAggregate>();
  }

  private async insertWithLockedSequence(
    entityManager: EntityManager,
    input: InsertMessageInput,
  ): Promise<Message> {
    await entityManager
      .createQueryBuilder(Chat, 'chat')
      .setLock('pessimistic_write')
      .where('chat.id = :chatId', { chatId: input.chatId })
      .getOne();

    const maxSequenceRow = await entityManager
      .createQueryBuilder(Message, 'message')
      .select('COALESCE(MAX(message.sequence), 0)', 'maxSequence')
      .where('message.chatId = :chatId', { chatId: input.chatId })
      .getRawOne<{ maxSequence: string }>();

    const nextSequence = Number(maxSequenceRow?.maxSequence ?? '0') + 1;
    const messageEntity = entityManager.create(Message, {
      chatId: input.chatId,
      chatCharacterId: input.chatCharacterId ?? null,
      sequence: nextSequence,
      senderRole: input.senderRole,
      content: input.content,
      status: input.status,
      providerModelId: input.providerModelId ?? null,
      promptTokens: input.promptTokens ?? null,
      completionTokens: input.completionTokens ?? null,
      estimatedCostUsd: input.estimatedCostUsd ?? null,
      rpgEvent: input.rpgEvent ?? null,
      isSummarized: false,
    });

    const savedMessage = await entityManager.save(Message, messageEntity);
    await entityManager.update(
      Chat,
      { id: input.chatId },
      { lastActivityAt: new Date() },
    );

    return savedMessage;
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

  private sumNullableIntegers(
    firstValue: number | null,
    secondValue: number | null,
  ): number | null {
    if (firstValue === null && secondValue === null) {
      return null;
    }
    return (firstValue ?? 0) + (secondValue ?? 0);
  }

  private sumNullableCosts(
    firstCost: string | null,
    secondCost: string | null,
  ): string | null {
    if (firstCost === null && secondCost === null) {
      return null;
    }
    return (Number(firstCost ?? '0') + Number(secondCost ?? '0')).toFixed(8);
  }
}
