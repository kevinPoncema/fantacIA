import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ChatCharacter } from '../entities/chat-character.entity';
import type { ChatCharacterRole } from '../entities/domain.types';

export interface AddChatCharacterInput {
  chatId: string;
  characterId: string;
  roleInChat: ChatCharacterRole;
  isActiveInScene: boolean;
  localNotes: string | null;
}

export interface UpdateChatCharacterInput {
  roleInChat?: ChatCharacterRole;
  isActiveInScene?: boolean;
  localNotes?: string | null;
}

@Injectable()
export class ChatCharacterRepository {
  constructor(
    @InjectRepository(ChatCharacter)
    private readonly ormRepository: Repository<ChatCharacter>,
  ) {}

  findByChatIdWithCharacter(chatId: string): Promise<ChatCharacter[]> {
    return this.ormRepository.find({
      where: { chatId },
      relations: { character: true },
      order: { roleInChat: 'ASC' },
    });
  }

  async findByChatIdsWithCharacter(
    chatIds: string[],
  ): Promise<Map<string, ChatCharacter[]>> {
    const charactersByChatId = new Map<string, ChatCharacter[]>();
    if (chatIds.length === 0) {
      return charactersByChatId;
    }

    const links = await this.ormRepository.find({
      where: { chatId: In(chatIds) },
      relations: { character: true },
    });

    for (const link of links) {
      const existingLinks = charactersByChatId.get(link.chatId) ?? [];
      existingLinks.push(link);
      charactersByChatId.set(link.chatId, existingLinks);
    }

    return charactersByChatId;
  }

  findByIdInChat(
    chatCharacterId: string,
    chatId: string,
  ): Promise<ChatCharacter | null> {
    return this.ormRepository.findOne({
      where: { id: chatCharacterId, chatId },
      relations: { character: true },
    });
  }

  findByChatAndCharacter(
    chatId: string,
    characterId: string,
  ): Promise<ChatCharacter | null> {
    return this.ormRepository.findOne({
      where: { chatId, characterId },
    });
  }

  async addCharacter(input: AddChatCharacterInput): Promise<ChatCharacter> {
    const newLink = this.ormRepository.create(input);
    const savedLink = await this.ormRepository.save(newLink);
    return (await this.findByIdInChat(
      savedLink.id,
      savedLink.chatId,
    )) as ChatCharacter;
  }

  async updateCharacter(
    chatCharacterId: string,
    chatId: string,
    input: UpdateChatCharacterInput,
  ): Promise<ChatCharacter | null> {
    const updateFields: Partial<ChatCharacter> = {
      ...(input.roleInChat !== undefined ? { roleInChat: input.roleInChat } : {}),
      ...(input.isActiveInScene !== undefined
        ? { isActiveInScene: input.isActiveInScene }
        : {}),
      ...(input.localNotes !== undefined ? { localNotes: input.localNotes } : {}),
    };

    if (Object.keys(updateFields).length > 0) {
      await this.ormRepository.update(
        { id: chatCharacterId, chatId },
        updateFields,
      );
    }

    return this.findByIdInChat(chatCharacterId, chatId);
  }

  async removeFromChat(
    chatCharacterId: string,
    chatId: string,
  ): Promise<boolean> {
    const deleteResult = await this.ormRepository.delete({
      id: chatCharacterId,
      chatId,
    });
    return (deleteResult.affected ?? 0) > 0;
  }
}
