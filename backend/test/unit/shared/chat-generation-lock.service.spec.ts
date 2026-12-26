import { GenerationInProgressException } from '../../../src/shared/exceptions/chat.exceptions';
import { ChatGenerationLockService } from '../../../src/shared/services/chat-generation-lock.service';

describe('ChatGenerationLockService', () => {
  it('U-LCK-01: allows re-acquisition after release and isolates locks across different chatIds', () => {
    const lockService = new ChatGenerationLockService();

    lockService.acquireLock('chat-a');
    expect(() => lockService.acquireLock('chat-b')).not.toThrow();

    lockService.releaseLock('chat-a');
    expect(() => lockService.acquireLock('chat-a')).not.toThrow();

    lockService.releaseLock('chat-a');
    lockService.releaseLock('chat-b');
  });

  it('U-LCK-02: throws retryable 409 GenerationInProgressException on concurrent acquisition of the same chatId', () => {
    const lockService = new ChatGenerationLockService();
    lockService.acquireLock('chat-a');

    let caughtError: unknown;
    try {
      lockService.acquireLock('chat-a');
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(GenerationInProgressException);
    expect((caughtError as GenerationInProgressException).httpStatus).toBe(409);
    expect((caughtError as GenerationInProgressException).retryable).toBe(true);
  });
});
