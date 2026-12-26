import { Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Character } from './character.entity';
import { Tag } from './tag.entity';

@Entity({ name: 'character_tags' })
export class CharacterTag {
  @PrimaryColumn({ name: 'character_id', type: 'uuid' })
  characterId: string;

  @PrimaryColumn({ name: 'tag_id', type: 'uuid' })
  tagId: string;

  @ManyToOne(() => Character, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'character_id' })
  character: Character;

  @ManyToOne(() => Tag, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'tag_id' })
  tag: Tag;
}
