import { Injectable } from '@nestjs/common';
import type { CreatePersonaDto, UpdatePersonaDto } from '../dto/persona.dto';
import type { Persona } from '../entities/persona.entity';
import { PersonaNotFoundException } from '../exceptions/persona.exceptions';
import { PersonaRepository } from '../repositories/persona.repository';

export interface PersonaView {
  id: string;
  name: string;
  pronouns: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class PersonaService {
  constructor(private readonly personaRepository: PersonaRepository) {}

  async listPersonas(userId: string): Promise<{ items: PersonaView[] }> {
    const personas = await this.personaRepository.findAllByUserId(userId);
    return {
      items: personas.map((persona) => this.toPersonaView(persona)),
    };
  }

  async createPersona(
    userId: string,
    dto: CreatePersonaDto,
  ): Promise<PersonaView> {
    const createdPersona = await this.personaRepository.createPersona({
      userId,
      name: dto.name.trim(),
      pronouns: dto.pronouns?.trim() ?? null,
      description: dto.description?.trim() ?? null,
    });
    return this.toPersonaView(createdPersona);
  }

  async getPersona(userId: string, personaId: string): Promise<PersonaView> {
    const persona = await this.personaRepository.findOwnedById(
      personaId,
      userId,
    );
    if (!persona) {
      throw new PersonaNotFoundException();
    }
    return this.toPersonaView(persona);
  }

  async updatePersona(
    userId: string,
    personaId: string,
    dto: UpdatePersonaDto,
  ): Promise<PersonaView> {
    await this.assertPersonaExists(userId, personaId);

    const updatedPersona = await this.personaRepository.updateOwnedPersona(
      personaId,
      userId,
      {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.pronouns !== undefined
          ? { pronouns: dto.pronouns === null ? null : dto.pronouns.trim() }
          : {}),
        ...(dto.description !== undefined
          ? {
              description:
                dto.description === null ? null : dto.description.trim(),
            }
          : {}),
      },
    );

    if (!updatedPersona) {
      throw new PersonaNotFoundException();
    }
    return this.toPersonaView(updatedPersona);
  }

  async deletePersona(userId: string, personaId: string): Promise<void> {
    const wasDeleted = await this.personaRepository.deleteOwnedPersona(
      personaId,
      userId,
    );
    if (!wasDeleted) {
      throw new PersonaNotFoundException();
    }
  }

  private async assertPersonaExists(
    userId: string,
    personaId: string,
  ): Promise<Persona> {
    const existingPersona = await this.personaRepository.findOwnedById(
      personaId,
      userId,
    );
    if (!existingPersona) {
      throw new PersonaNotFoundException();
    }
    return existingPersona;
  }

  private toPersonaView(persona: Persona): PersonaView {
    return {
      id: persona.id,
      name: persona.name,
      pronouns: persona.pronouns,
      description: persona.description,
      createdAt: persona.createdAt.toISOString(),
      updatedAt: persona.updatedAt.toISOString(),
    };
  }
}
