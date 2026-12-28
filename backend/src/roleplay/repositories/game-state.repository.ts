import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import type { AiProvider } from '../../ai/catalogs/ai-provider.types';
import { ChatCharacter } from '../../shared/entities/chat-character.entity';
import { Chat } from '../../shared/entities/chat.entity';
import type { DiceBiasMode } from '../../shared/entities/domain.types';
import { MemorySummary } from '../../shared/entities/memory-summary.entity';
import { Message } from '../../shared/entities/message.entity';
import type {
  CreateChatParticipantInput,
  InitialMemorySummaryInput,
} from '../../shared/repositories/chat.repository';
import {
  GameState,
  type GameStateAttribute,
  type GameStateInventoryItem,
  type GameStateNpcNote,
  type GameStatePreviousTurnSnapshot,
} from '../entities/game-state.entity';

export interface MutableGameStateFields {
  location: string | null;
  currentObjective: string | null;
  attributes: GameStateAttribute[];
  inventory: GameStateInventoryItem[];
  npcNotes: GameStateNpcNote[];
  activeStatuses: string[];
}

export interface CreateRoleplayBundleInput {
  userId: string;
  personaId: string | null;
  personaSnapshot: string | null;
  title: string | null;
  activeProvider: AiProvider;
  activeModelKey: string;
  maxOutputTokens: number;
  diceBiasMode: DiceBiasMode;
  participants: CreateChatParticipantInput[];
  welcomeMessageContent: string | null;
  initialMemorySummary?: InitialMemorySummaryInput;
  initialGameState: MutableGameStateFields & {
    initialScenario?: string | null;
  };
}

export interface InvalidateAndRestoreTurnInput {
  chatId: string;
  displacedMessageIds: string[];
  shouldRestoreSnapshot: boolean;
  expectedTurnUserSequence: number;
}

export interface EditUserTurnAndRestoreInput extends InvalidateAndRestoreTurnInput {
  newUserContent: string;
}

@Injectable()
export class GameStateRepository {
  constructor(
    @InjectRepository(GameState)
    private readonly ormRepository: Repository<GameState>,
    private readonly dataSource: DataSource,
  ) {}

  findByChatId(chatId: string): Promise<GameState | null> {
    return this.ormRepository.findOne({ where: { chatId } });
  }

  async createRoleplayChatBundle(input: CreateRoleplayBundleInput): Promise<{
    chat: Chat;
    chatCharacters: ChatCharacter[];
    gameState: GameState;
    initialMessages: Message[];
  }> {
    return this.dataSource.transaction(async (entityManager) => {
      const chatEntity = entityManager.create(Chat, {
        userId: input.userId,
        personaId: input.personaId,
        personaSnapshot: input.personaSnapshot,
        title: input.title,
        mode: 'roleplay_game',
        activeProvider: input.activeProvider,
        activeModelKey: input.activeModelKey,
        maxOutputTokens: input.maxOutputTokens,
        diceBiasMode: input.diceBiasMode,
        lastActivityAt: new Date(),
      });
      const savedChat = await entityManager.save(Chat, chatEntity);

      const participantEntities = input.participants.map((participant) =>
        entityManager.create(ChatCharacter, {
          chatId: savedChat.id,
          characterId: participant.characterId,
          roleInChat: participant.roleInChat,
          isActiveInScene: participant.isActiveInScene,
          localNotes: participant.localNotes,
        }),
      );
      const savedParticipants = await entityManager.save(
        ChatCharacter,
        participantEntities,
      );

      const gameStateEntity = entityManager.create(GameState, {
        chatId: savedChat.id,
        location: input.initialGameState.location,
        currentObjective: input.initialGameState.currentObjective,
        initialScenario: input.initialGameState.initialScenario ?? null,
        attributes: input.initialGameState.attributes,
        inventory: input.initialGameState.inventory,
        npcNotes: input.initialGameState.npcNotes,
        activeStatuses: input.initialGameState.activeStatuses,
        previousTurnSnapshot: null,
      });
      const savedGameState = await entityManager.save(GameState, gameStateEntity);

      const initialMessages: Message[] = [];
      if (input.welcomeMessageContent !== null) {
        const gmParticipant =
          savedParticipants.find((entry) => entry.roleInChat === 'game_master') ??
          savedParticipants[0] ??
          null;
        const welcomeEntity = entityManager.create(Message, {
          chatId: savedChat.id,
          chatCharacterId: gmParticipant ? gmParticipant.id : null,
          sequence: 1,
          senderRole: 'assistant',
          content: input.welcomeMessageContent,
          status: 'valid',
          providerModelId: null,
          promptTokens: null,
          completionTokens: null,
          estimatedCostUsd: null,
          rpgEvent: null,
          isSummarized: false,
        });
        initialMessages.push(await entityManager.save(Message, welcomeEntity));
      }

      if (input.initialMemorySummary) {
        // La restricción chk_memory_summaries_start_sequence exige secuencia inicial >= 1.
        const initialSummaryEntity = entityManager.create(MemorySummary, {
          chatId: savedChat.id,
          summaryText: input.initialMemorySummary.summaryText,
          startSequence: 1,
          endSequence: 1,
          tokenCount: input.initialMemorySummary.tokenCount,
        });
        await entityManager.save(MemorySummary, initialSummaryEntity);
      }

      const loadedParticipants = await entityManager.find(ChatCharacter, {
        where: { chatId: savedChat.id },
        relations: { character: true },
        order: { roleInChat: 'ASC' },
      });

      return {
        chat: savedChat,
        chatCharacters: loadedParticipants,
        gameState: savedGameState,
        initialMessages,
      };
    });
  }

  async updateMutableFields(
    chatId: string,
    partialFields: Partial<MutableGameStateFields>,
  ): Promise<GameState | null> {
    if (Object.keys(partialFields).length > 0) {
      await this.ormRepository.update({ chatId }, partialFields);
    }
    return this.findByChatId(chatId);
  }

  async applyPatchWithSnapshot(
    chatId: string,
    snapshot: GameStatePreviousTurnSnapshot,
    nextFields: MutableGameStateFields,
  ): Promise<GameState> {
    return this.dataSource.transaction(async (entityManager) => {
      await entityManager.update(
        GameState,
        { chatId },
        {
          location: nextFields.location,
          currentObjective: nextFields.currentObjective,
          attributes: nextFields.attributes,
          inventory: nextFields.inventory,
          npcNotes: nextFields.npcNotes,
          activeStatuses: nextFields.activeStatuses,
          previousTurnSnapshot: snapshot,
        },
      );
      return (await entityManager.findOne(GameState, {
        where: { chatId },
      })) as GameState;
    });
  }

  async restoreFromPreviousSnapshot(
    chatId: string,
    expectedTurnUserSequence?: number,
  ): Promise<GameState | null> {
    return this.dataSource.transaction(async (entityManager) =>
      this.restoreSnapshotInTransaction(
        entityManager,
        chatId,
        expectedTurnUserSequence,
      ),
    );
  }

  async invalidateMessagesAndRestoreSnapshot(
    input: InvalidateAndRestoreTurnInput,
  ): Promise<GameState | null> {
    return this.dataSource.transaction(async (entityManager) => {
      if (input.displacedMessageIds.length > 0) {
        await entityManager.update(
          Message,
          { id: In(input.displacedMessageIds) },
          { status: 'invalidated' },
        );
      }

      if (input.shouldRestoreSnapshot) {
        return this.restoreSnapshotInTransaction(
          entityManager,
          input.chatId,
          input.expectedTurnUserSequence,
        );
      }

      return entityManager.findOne(GameState, {
        where: { chatId: input.chatId },
      });
    });
  }

  async invalidateReplaceUserTurnAndRestoreSnapshot(
    input: EditUserTurnAndRestoreInput,
  ): Promise<{ replacedMessage: Message; gameState: GameState | null }> {
    return this.dataSource.transaction(async (entityManager) => {
      await entityManager
        .createQueryBuilder(Chat, 'chat')
        .setLock('pessimistic_write')
        .where('chat.id = :chatId', { chatId: input.chatId })
        .getOne();

      if (input.displacedMessageIds.length > 0) {
        await entityManager.update(
          Message,
          { id: In(input.displacedMessageIds) },
          { status: 'invalidated' },
        );
      }

      const maxSequenceRow = await entityManager
        .createQueryBuilder(Message, 'message')
        .select('COALESCE(MAX(message.sequence), 0)', 'maxSequence')
        .where('message.chatId = :chatId', { chatId: input.chatId })
        .getRawOne<{ maxSequence: string }>();

      const nextSequence = Number(maxSequenceRow?.maxSequence ?? '0') + 1;
      const replacementEntity = entityManager.create(Message, {
        chatId: input.chatId,
        chatCharacterId: null,
        sequence: nextSequence,
        senderRole: 'user',
        content: input.newUserContent,
        status: 'valid',
        providerModelId: null,
        promptTokens: null,
        completionTokens: null,
        estimatedCostUsd: null,
        rpgEvent: null,
        isSummarized: false,
      });
      const replacedMessage = await entityManager.save(Message, replacementEntity);

      await entityManager.update(
        Chat,
        { id: input.chatId },
        { lastActivityAt: new Date() },
      );

      const gameState = input.shouldRestoreSnapshot
        ? await this.restoreSnapshotInTransaction(
            entityManager,
            input.chatId,
            input.expectedTurnUserSequence,
          )
        : await entityManager.findOne(GameState, {
            where: { chatId: input.chatId },
          });

      return { replacedMessage, gameState };
    });
  }

  private async restoreSnapshotInTransaction(
    entityManager: EntityManager,
    chatId: string,
    expectedTurnUserSequence?: number,
  ): Promise<GameState | null> {
    const currentState = await entityManager.findOne(GameState, {
      where: { chatId },
    });
    if (!currentState) {
      return null;
    }

    const snapshot = currentState.previousTurnSnapshot;
    if (!snapshot) {
      return currentState;
    }

    const hasMismatchedTurn =
      expectedTurnUserSequence !== undefined &&
      snapshot.turnUserMessageSequence !== undefined &&
      snapshot.turnUserMessageSequence !== null &&
      snapshot.turnUserMessageSequence !== expectedTurnUserSequence;
    if (hasMismatchedTurn) {
      return currentState;
    }

    await entityManager.update(
      GameState,
      { chatId },
      {
        location: snapshot.location,
        currentObjective: snapshot.currentObjective,
        attributes: snapshot.attributes,
        inventory: snapshot.inventory,
        npcNotes: snapshot.npcNotes,
        activeStatuses: snapshot.activeStatuses,
        previousTurnSnapshot: null,
      },
    );

    return entityManager.findOne(GameState, { where: { chatId } });
  }
}
