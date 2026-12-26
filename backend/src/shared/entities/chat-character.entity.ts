import {
  Check,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Character } from './character.entity';
import { Chat } from './chat.entity';
import type { ChatCharacterRole } from './domain.types';

@Entity({ name: 'chat_characters' })
@Unique('uq_chat_characters_chat_character', ['chatId', 'characterId'])
@Check(
  'chk_chat_characters_role_in_chat',
  `"role_in_chat" IN ('game_master', 'primary', 'companion')`,
)
export class ChatCharacter {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'chat_id', type: 'uuid' })
  chatId: string;

  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat: Chat;

  @Column({ name: 'character_id', type: 'uuid' })
  characterId: string;

  @ManyToOne(() => Character, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'character_id' })
  character: Character;

  @Column({
    name: 'role_in_chat',
    type: 'varchar',
    length: 24,
    default: 'primary',
  })
  roleInChat: ChatCharacterRole;

  @Column({ name: 'is_active_in_scene', type: 'boolean', default: true })
  isActiveInScene: boolean;

  @Column({ name: 'local_notes', type: 'text', nullable: true, default: null })
  localNotes: string | null;
}
