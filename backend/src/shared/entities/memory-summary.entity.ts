import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Chat } from './chat.entity';

@Entity({ name: 'memory_summaries' })
@Index('idx_memory_summaries_chat_end_sequence', ['chatId', 'endSequence'])
@Check('chk_memory_summaries_start_sequence', `"start_sequence" > 0`)
@Check('chk_memory_summaries_sequence_range', `"end_sequence" >= "start_sequence"`)
@Check('chk_memory_summaries_token_count', `"token_count" >= 0`)
export class MemorySummary {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'chat_id', type: 'uuid' })
  chatId: string;

  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat: Chat;

  @Column({ name: 'summary_text', type: 'text' })
  summaryText: string;

  @Column({ name: 'start_sequence', type: 'integer' })
  startSequence: number;

  @Column({ name: 'end_sequence', type: 'integer' })
  endSequence: number;

  @Column({ name: 'token_count', type: 'integer', default: 0 })
  tokenCount: number;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  createdAt: Date;
}
