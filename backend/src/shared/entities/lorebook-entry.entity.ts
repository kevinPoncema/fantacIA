import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Character } from './character.entity';

@Entity({ name: 'lorebook_entries' })
@Index('idx_lorebook_entries_character_enabled_priority', [
  'characterId',
  'isEnabled',
  'priority',
])
export class LorebookEntry {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'character_id', type: 'uuid', nullable: true, default: null })
  characterId: string | null;

  @ManyToOne(() => Character, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'character_id' })
  character: Character | null;

  @Column({ name: 'title', type: 'varchar', length: 120 })
  title: string;

  @Column({ name: 'content', type: 'text' })
  content: string;

  @Column({ name: 'keywords', type: 'text', array: true, default: () => `'{}'` })
  keywords: string[];

  @Column({ name: 'priority', type: 'integer', default: 10 })
  priority: number;

  @Column({ name: 'is_enabled', type: 'boolean', default: true })
  isEnabled: boolean;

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
