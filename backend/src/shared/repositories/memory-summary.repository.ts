import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MemorySummary } from '../entities/memory-summary.entity';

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
}
