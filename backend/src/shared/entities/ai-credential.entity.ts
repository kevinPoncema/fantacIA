import {
  Check,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { User } from './user.entity';

@Entity({ name: 'ai_credentials' })
@Unique('uq_ai_credentials_user_provider', ['userId', 'provider'])
@Check('chk_ai_credentials_provider', `"provider" IN ('openrouter', 'ollama')`)
export class AiCredential {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ name: 'provider', type: 'varchar', length: 32 })
  provider: AiProvider;

  @Column({
    name: 'encrypted_api_key',
    type: 'text',
    nullable: true,
    default: null,
    select: false,
  })
  encryptedApiKey: string | null;

  @Column({ name: 'key_mask', type: 'varchar', length: 32, nullable: true, default: null })
  keyMask: string | null;

  @Column({
    name: 'preferred_model_key',
    type: 'varchar',
    length: 80,
    nullable: true,
    default: null,
  })
  preferredModelKey: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  updatedAt: Date;
}
