import {
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Chat } from '../../shared/entities/chat.entity';

export interface GameStateAttribute {
  key: string;
  name: string;
  description?: string | null;
  currentValue: number;
  maxValue?: number | null;
}

export interface GameStateInventoryItem {
  name: string;
  quantity: number;
  description?: string | null;
  numericProps?: Record<string, number>;
}

export interface GameStateNpcNote {
  name: string;
  note: string;
}

export interface GameStatePreviousTurnSnapshot {
  location: string | null;
  currentObjective: string | null;
  attributes: GameStateAttribute[];
  inventory: GameStateInventoryItem[];
  npcNotes: GameStateNpcNote[];
  activeStatuses: string[];
  turnUserMessageSequence?: number | null;
  capturedAt: string;
}

@Entity({ name: 'game_states' })
export class GameState {
  @PrimaryColumn({ name: 'chat_id', type: 'uuid' })
  chatId: string;

  // Relación unidireccional: SharedModule no importa ni conoce RoleplayModule.
  @OneToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat: Chat;

  @Column({ name: 'location', type: 'varchar', length: 160, nullable: true, default: null })
  location: string | null;

  @Column({ name: 'current_objective', type: 'text', nullable: true, default: null })
  currentObjective: string | null;

  @Column({ name: 'initial_scenario', type: 'text', nullable: true, default: null })
  initialScenario: string | null;

  @Column({ name: 'attributes', type: 'jsonb', default: () => `'[]'::jsonb` })
  attributes: GameStateAttribute[];

  @Column({ name: 'inventory', type: 'jsonb', default: () => `'[]'::jsonb` })
  inventory: GameStateInventoryItem[];

  @Column({ name: 'npc_notes', type: 'jsonb', default: () => `'[]'::jsonb` })
  npcNotes: GameStateNpcNote[];

  @Column({ name: 'active_statuses', type: 'jsonb', default: () => `'[]'::jsonb` })
  activeStatuses: string[];

  @Column({
    name: 'previous_turn_snapshot',
    type: 'jsonb',
    nullable: true,
    default: null,
  })
  previousTurnSnapshot: GameStatePreviousTurnSnapshot | null;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  updatedAt: Date;
}
