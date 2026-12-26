import type { DataSource, Repository } from 'typeorm';
import type { Message } from '../entities/message.entity';
import { GenerationInProgressException } from '../exceptions/chat.exceptions';
import { ChatGenerationLockService } from '../services/chat-generation-lock.service';
import { MessageRepository } from './message.repository';

function createMessageStub(sequence: number, id = `msg-${sequence}`): Message {
  return {
    id,
    chatId: 'chat-1',
    chatCharacterId: null,
    sequence,
    senderRole: 'user',
    content: `Message ${sequence}`,
    status: 'valid',
    providerModelId: null,
    promptTokens: null,
    completionTokens: null,
    estimatedCostUsd: null,
    rpgEvent: null,
    isSummarized: false,
    createdAt: new Date(),
  } as Message;
}

describe('MessageRepository and ChatGenerationLockService', () => {
  describe('MessageRepository', () => {
    it('paginates backward on beforeSequence using DESC query and reverses results into ascending order', async () => {
      const orderBySpy = jest.fn().mockReturnThis();
      const takeSpy = jest.fn().mockReturnThis();
      const queryBuilder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: orderBySpy,
        take: takeSpy,
        getMany: jest.fn().mockResolvedValue([
          createMessageStub(9),
          createMessageStub(8),
          createMessageStub(7),
        ]),
      };

      const ormRepository = {
        createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      } as unknown as Repository<Message>;
      const dataSource = {} as DataSource;

      const repository = new MessageRepository(ormRepository, dataSource);
      const result = await repository.findByCursor({
        chatId: 'chat-1',
        includeInvalidated: false,
        includeFailed: false,
        beforeSequence: 10,
        limit: 2,
      });

      expect(orderBySpy).toHaveBeenCalledWith('message.sequence', 'DESC');
      expect(takeSpy).toHaveBeenCalledWith(3);
      expect(result.hasMore).toBe(true);
      expect(result.items.map((message) => message.sequence)).toEqual([8, 9]);
    });

    it('paginates forward on afterSequence in ASC order', async () => {
      const orderBySpy = jest.fn().mockReturnThis();
      const queryBuilder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: orderBySpy,
        take: jest.fn().mockReturnThis(),
        getMany: jest
          .fn()
          .mockResolvedValue([createMessageStub(3), createMessageStub(4)]),
      };

      const ormRepository = {
        createQueryBuilder: jest.fn().mockReturnValue(queryBuilder),
      } as unknown as Repository<Message>;
      const repository = new MessageRepository(ormRepository, {} as DataSource);

      const result = await repository.findByCursor({
        chatId: 'chat-1',
        includeInvalidated: false,
        includeFailed: false,
        afterSequence: 2,
        limit: 5,
      });

      expect(orderBySpy).toHaveBeenCalledWith('message.sequence', 'ASC');
      expect(result.hasMore).toBe(false);
      expect(result.items.map((message) => message.sequence)).toEqual([3, 4]);
    });

    it('filters out already summarized messages in findContextMessages', async () => {
      const findSpy = jest.fn().mockResolvedValue([]);
      const ormRepository = { find: findSpy } as unknown as Repository<Message>;
      const repository = new MessageRepository(ormRepository, {} as DataSource);

      await repository.findContextMessages('chat-1');

      expect(findSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            chatId: 'chat-1',
            isSummarized: false,
          }),
        }),
      );
    });

    it('acquires pessimistic_write lock on chat row and assigns non-colliding sequential numbers concurrently', async () => {
      let currentMaxSequence = 0;
      let lockQueue = Promise.resolve();
      const lockCalls: string[] = [];

      const dataSource = {
        transaction: jest.fn(async (callback: (em: unknown) => Promise<unknown>) => {
          const previous = lockQueue;
          let releaseLock!: () => void;
          lockQueue = new Promise<void>((resolve) => {
            releaseLock = resolve;
          });
          await previous;

          try {
            const entityManager = {
              createQueryBuilder: jest.fn((_entity: unknown, alias: string) => {
                if (alias === 'chat') {
                  return {
                    setLock: jest.fn((mode: string) => {
                      lockCalls.push(mode);
                      return {
                        where: jest.fn().mockReturnThis(),
                        getOne: jest.fn().mockResolvedValue({ id: 'chat-1' }),
                      };
                    }),
                  };
                }
                return {
                  select: jest.fn().mockReturnThis(),
                  where: jest.fn().mockReturnThis(),
                  getRawOne: jest.fn().mockResolvedValue({
                    maxSequence: String(currentMaxSequence),
                  }),
                };
              }),
              create: jest.fn((_entity: unknown, payload: Partial<Message>) => payload),
              save: jest.fn(async (_entity: unknown, payload: Partial<Message>) => {
                currentMaxSequence = payload.sequence as number;
                return { id: `msg-${payload.sequence}`, ...payload };
              }),
              update: jest.fn().mockResolvedValue({ affected: 1 }),
            };

            return await callback(entityManager);
          } finally {
            releaseLock();
          }
        }),
      } as unknown as DataSource;

      const repository = new MessageRepository({} as Repository<Message>, dataSource);

      const [first, second, third] = await Promise.all([
        repository.insertNextMessage({
          chatId: 'chat-1',
          senderRole: 'user',
          content: 'Uno',
          status: 'valid',
        }),
        repository.insertNextMessage({
          chatId: 'chat-1',
          senderRole: 'assistant',
          content: 'Dos',
          status: 'valid',
        }),
        repository.insertNextMessage({
          chatId: 'chat-1',
          senderRole: 'user',
          content: 'Tres',
          status: 'valid',
        }),
      ]);

      expect(lockCalls).toEqual([
        'pessimistic_write',
        'pessimistic_write',
        'pessimistic_write',
      ]);
      expect([first.sequence, second.sequence, third.sequence]).toEqual([1, 2, 3]);
    });
  });

  describe('ChatGenerationLockService', () => {
    it('throws 409 generation_in_progress on concurrent acquisition and allows re-acquisition after release', () => {
      const lockService = new ChatGenerationLockService();

      lockService.acquireLock('chat-1');
      expect(() => lockService.acquireLock('chat-1')).toThrow(
        GenerationInProgressException,
      );

      lockService.releaseLock('chat-1');
      expect(() => lockService.acquireLock('chat-1')).not.toThrow();
    });
  });
});
