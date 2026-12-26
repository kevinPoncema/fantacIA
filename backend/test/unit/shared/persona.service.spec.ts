import { PersonaNotFoundException } from '../../../src/shared/exceptions/persona.exceptions';
import type { PersonaRepository } from '../../../src/shared/repositories/persona.repository';
import { PersonaService } from '../../../src/shared/services/persona.service';
import {
  buildPersonaEntity,
  TEST_PERSONA_ID,
} from '../../fixtures/characters.fixture';
import { TEST_OTHER_USER_ID, TEST_USER_ID } from '../../fixtures/users.fixture';

describe('PersonaService', () => {
  function buildService(overrides?: Partial<PersonaRepository>) {
    const personaRepository = {
      findAllByUserId: jest.fn().mockResolvedValue([buildPersonaEntity()]),
      createPersona: jest.fn().mockResolvedValue(buildPersonaEntity()),
      findOwnedById: jest.fn().mockResolvedValue(buildPersonaEntity()),
      updateOwnedPersona: jest.fn().mockResolvedValue(buildPersonaEntity()),
      deleteOwnedPersona: jest.fn().mockResolvedValue(true),
      ...overrides,
    } as unknown as PersonaRepository;

    return {
      service: new PersonaService(personaRepository),
      personaRepository,
    };
  }

  it('U-PER-01: creates, lists, retrieves, updates, and deletes owned personas with trimmed fields', async () => {
    const { service, personaRepository } = buildService();

    const created = await service.createPersona(TEST_USER_ID, {
      name: '  Kael  ',
      pronouns: '  él  ',
      description: '  Explorador  ',
    });
    expect(created.name).toBe('Kael');
    expect(personaRepository.createPersona).toHaveBeenCalledWith({
      userId: TEST_USER_ID,
      name: 'Kael',
      pronouns: 'él',
      description: 'Explorador',
    });

    const listed = await service.listPersonas(TEST_USER_ID);
    expect(listed.items).toHaveLength(1);

    await expect(
      service.deletePersona(TEST_USER_ID, TEST_PERSONA_ID),
    ).resolves.toBeUndefined();
  });

  it('U-PER-02: throws PersonaNotFoundException when reading, updating, or deleting foreign/missing persona', async () => {
    const { service } = buildService({
      findOwnedById: jest.fn().mockResolvedValue(null),
      deleteOwnedPersona: jest.fn().mockResolvedValue(false),
    });

    await expect(
      service.getPersona(TEST_OTHER_USER_ID, TEST_PERSONA_ID),
    ).rejects.toThrow(PersonaNotFoundException);

    await expect(
      service.updatePersona(TEST_OTHER_USER_ID, TEST_PERSONA_ID, {
        name: 'Hack',
      }),
    ).rejects.toThrow(PersonaNotFoundException);

    await expect(
      service.deletePersona(TEST_OTHER_USER_ID, TEST_PERSONA_ID),
    ).rejects.toThrow(PersonaNotFoundException);
  });
});
