import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { MemorySummary } from '../entities/memory-summary.entity';
import { Message } from '../entities/message.entity';

export interface CreateMemorySummaryInput {
  chatId: string;
  summaryText: string;
  startSequence: number;
  endSequence: number;
  tokenCount: number;
}

@Injectable()
export class MemorySummaryRepository {
  constructor(
    @InjectRepository(MemorySummary)
    private readonly ormRepository: Repository<MemorySummary>,
    private readonly dataSource: DataSource,
  ) {}

  findByChatId(chatId: string): Promise<MemorySummary[]> {
    return this.ormRepository.find({
      where: { chatId },
      order: { endSequence: 'ASC' },
    });
  }

  createSummary(input: CreateMemorySummaryInput): Promise<MemorySummary> {
    const newSummary = this.ormRepository.create(input);
    return this.ormRepository.save(newSummary);
  }

  async createSummaryAndMarkMessages(
    input: CreateMemorySummaryInput,
    messageIds: string[],
  ): Promise<MemorySummary> {
    return this.dataSource.transaction(async (entityManager) => {
      const summaryEntity = entityManager.create(MemorySummary, input);
      const savedSummary = await entityManager.save(MemorySummary, summaryEntity);

      if (messageIds.length > 0) {
        await entityManager.update(
          Message,
          { id: In(messageIds), chatId: input.chatId },
          { isSummarized: true },
        );
      }

      return savedSummary;
    });
  }
}
