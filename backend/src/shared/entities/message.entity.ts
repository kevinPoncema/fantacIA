import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { ChatCharacter } from './chat-character.entity';
import { Chat } from './chat.entity';
import type {
  MessageRpgEvent,
  MessageSenderRole,
  MessageStatus,
} from './domain.types';

@Entity({ name: 'messages' })
@Unique('uq_messages_chat_sequence', ['chatId', 'sequence'])
@Index('idx_messages_chat_status_sequence', ['chatId', 'status', 'sequence'])
@Index('idx_messages_chat_status_summarized_sequence', [
  'chatId',
  'status',
  'isSummarized',
  'sequence',
])
@Check('chk_messages_sequence', `"sequence" > 0`)
@Check(
  'chk_messages_sender_role',
  `"sender_role" IN ('user', 'assistant', 'system')`,
)
@Check(
  'chk_messages_status',
  `"status" IN ('valid', 'invalidated', 'failed', 'incomplete')`,
)
@Check(
  'chk_messages_prompt_tokens',
  `"prompt_tokens" IS NULL OR "prompt_tokens" >= 0`,
)
@Check(
  'chk_messages_completion_tokens',
  `"completion_tokens" IS NULL OR "completion_tokens" >= 0`,
)
@Check(
  'chk_messages_estimated_cost_usd',
  `"estimated_cost_usd" IS NULL OR "estimated_cost_usd" >= 0`,
)
export class Message {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'chat_id', type: 'uuid' })
  chatId: string;

  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat: Chat;

  @Column({ name: 'chat_character_id', type: 'uuid', nullable: true, default: null })
  chatCharacterId: string | null;

  @ManyToOne(() => ChatCharacter, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'chat_character_id' })
  chatCharacter: ChatCharacter | null;

  @Column({ name: 'sequence', type: 'integer' })
  sequence: number;

  @Column({ name: 'sender_role', type: 'varchar', length: 16 })
  senderRole: MessageSenderRole;

  @Column({ name: 'content', type: 'text' })
  content: string;

  @Column({ name: 'status', type: 'varchar', length: 16, default: 'valid' })
  status: MessageStatus;

  @Column({
    name: 'provider_model_id',
    type: 'varchar',
    length: 160,
    nullable: true,
    default: null,
  })
  providerModelId: string | null;

  @Column({ name: 'prompt_tokens', type: 'integer', nullable: true, default: null })
  promptTokens: number | null;

  @Column({ name: 'completion_tokens', type: 'integer', nullable: true, default: null })
  completionTokens: number | null;

  @Column({
    name: 'estimated_cost_usd',
    type: 'numeric',
    precision: 12,
    scale: 8,
    nullable: true,
    default: null,
  })
  estimatedCostUsd: string | null;

  @Column({ name: 'rpg_event', type: 'jsonb', nullable: true, default: null })
  rpgEvent: MessageRpgEvent | null;

  @Column({ name: 'is_summarized', type: 'boolean', default: false })
  isSummarized: boolean;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  createdAt: Date;
}
