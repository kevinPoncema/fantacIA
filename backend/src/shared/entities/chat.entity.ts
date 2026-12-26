import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import type { ChatMode, DiceBiasMode } from './domain.types';
import { Persona } from './persona.entity';
import { User } from './user.entity';

@Entity({ name: 'chats' })
// Índice ("user_id", "last_activity_at" DESC) gestionado por migración para preservar orden DESC en PostgreSQL.
@Index('idx_chats_user_last_activity', { synchronize: false })
@Check('chk_chats_mode', `"mode" IN ('standard_chat', 'roleplay_game')`)
@Check('chk_chats_active_provider', `"active_provider" IN ('openrouter', 'ollama')`)
@Check('chk_chats_max_output_tokens', `"max_output_tokens" > 0`)
@Check('chk_chats_dice_bias_mode', `"dice_bias_mode" IN ('fair', 'favorable', 'epic')`)
export class Chat {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'persona_id', type: 'uuid', nullable: true, default: null })
  personaId: string | null;

  @ManyToOne(() => Persona, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'persona_id' })
  persona: Persona | null;

  @Column({ name: 'persona_snapshot', type: 'text', nullable: true, default: null })
  personaSnapshot: string | null;

  @Column({ name: 'title', type: 'varchar', length: 160, nullable: true, default: null })
  title: string | null;

  @Column({ name: 'mode', type: 'varchar', length: 32 })
  mode: ChatMode;

  @Column({ name: 'active_provider', type: 'varchar', length: 32 })
  activeProvider: AiProvider;

  @Column({ name: 'active_model_key', type: 'varchar', length: 80 })
  activeModelKey: string;

  @Column({ name: 'max_output_tokens', type: 'integer', default: 600 })
  maxOutputTokens: number;

  @Column({ name: 'dice_bias_mode', type: 'varchar', length: 16, default: 'fair' })
  diceBiasMode: DiceBiasMode;

  @Column({
    name: 'last_activity_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  lastActivityAt: Date;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  createdAt: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  updatedAt: Date;
}
