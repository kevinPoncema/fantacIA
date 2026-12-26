import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Persona } from '../entities/persona.entity';

export interface CreatePersonaInput {
  userId: string;
  name: string;
  pronouns: string | null;
  description: string | null;
}

export interface UpdatePersonaInput {
  name?: string;
  pronouns?: string | null;
  description?: string | null;
}

@Injectable()
export class PersonaRepository {
  constructor(
    @InjectRepository(Persona)
    private readonly ormRepository: Repository<Persona>,
  ) {}

  findAllByUserId(userId: string): Promise<Persona[]> {
    return this.ormRepository.find({
      where: { userId },
      order: { updatedAt: 'DESC' },
    });
  }

  findOwnedById(personaId: string, userId: string): Promise<Persona | null> {
    return this.ormRepository.findOne({
      where: { id: personaId, userId },
    });
  }

  createPersona(input: CreatePersonaInput): Promise<Persona> {
    const newPersona = this.ormRepository.create(input);
    return this.ormRepository.save(newPersona);
  }

  async updateOwnedPersona(
    personaId: string,
    userId: string,
    input: UpdatePersonaInput,
  ): Promise<Persona | null> {
    const updateFields: Partial<Persona> = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.pronouns !== undefined ? { pronouns: input.pronouns } : {}),
      ...(input.description !== undefined
        ? { description: input.description }
        : {}),
    };

    if (Object.keys(updateFields).length > 0) {
      await this.ormRepository.update({ id: personaId, userId }, updateFields);
    }

    return this.findOwnedById(personaId, userId);
  }

  async deleteOwnedPersona(personaId: string, userId: string): Promise<boolean> {
    const deleteResult = await this.ormRepository.delete({
      id: personaId,
      userId,
    });
    return (deleteResult.affected ?? 0) > 0;
  }
}
