import { Injectable } from '@nestjs/common';
import { GenerationInProgressException } from '../exceptions/chat.exceptions';

@Injectable()
export class ChatGenerationLockService {
  private readonly activeChatLocks = new Set<string>();

  acquireLock(chatId: string): void {
    if (this.activeChatLocks.has(chatId)) {
      throw new GenerationInProgressException();
    }
    this.activeChatLocks.add(chatId);
  }

  isLocked(chatId: string): boolean {
    return this.activeChatLocks.has(chatId);
  }

  releaseLock(chatId: string): void {
    this.activeChatLocks.delete(chatId);
  }
}
