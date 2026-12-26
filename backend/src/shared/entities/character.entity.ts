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
import type {
  AvatarSource,
  CharacterStatus,
  CharacterVisibility,
  ChatMode,
  ImageGenerationMeta,
} from './domain.types';
import { User } from './user.entity';

@Entity({ name: 'characters' })
@Index('idx_characters_status_visibility_created', ['status', 'visibility', 'createdAt'])
@Index('idx_characters_creator_status', ['creatorId', 'status'])
@Check(
  'chk_characters_suggested_mode',
  `"suggested_mode" IN ('standard_chat', 'roleplay_game')`,
)
@Check('chk_characters_visibility', `"visibility" IN ('public', 'private')`)
@Check('chk_characters_status', `"status" IN ('active', 'archived')`)
@Check(
  'chk_characters_avatar_source',
  `"avatar_source" IN ('external_url', 's3_storage', 'ai_generated')`,
)
export class Character {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'creator_id', type: 'uuid' })
  creatorId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'creator_id' })
  creator: User;

  @Column({ name: 'name', type: 'varchar', length: 80 })
  name: string;

  @Column({ name: 'introduction', type: 'text' })
  introduction: string;

  @Column({ name: 'personality', type: 'text' })
  personality: string;

  @Column({ name: 'welcome_message', type: 'text' })
  welcomeMessage: string;

  @Column({
    name: 'suggested_mode',
    type: 'varchar',
    length: 32,
    default: 'standard_chat',
  })
  suggestedMode: ChatMode;

  @Column({
    name: 'visibility',
    type: 'varchar',
    length: 16,
    default: 'private',
  })
  visibility: CharacterVisibility;

  @Column({ name: 'allow_derivatives', type: 'boolean', default: false })
  allowDerivatives: boolean;

  @Column({
    name: 'status',
    type: 'varchar',
    length: 16,
    default: 'active',
  })
  status: CharacterStatus;

  @Column({
    name: 'avatar_source',
    type: 'varchar',
    length: 24,
    default: 'external_url',
  })
  avatarSource: AvatarSource;

  @Column({ name: 'avatar_reference', type: 'text' })
  avatarReference: string;

  @Column({
    name: 'image_generation_meta',
    type: 'jsonb',
    nullable: true,
    default: null,
  })
  imageGenerationMeta: ImageGenerationMeta | null;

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
