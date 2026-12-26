import { defineStore } from 'pinia';
import { ref } from 'vue';
import {
  charactersApi,
  personasApi,
  tagsApi,
  type ListCharactersParams,
  type LorebookEntryPayload,
  type PersonaPayload,
  type SaveCharacterPayload,
} from '@/api/world.api';
import type {
  CharacterRecord,
  LorebookEntryRecord,
  PaginationMeta,
  PersonaRecord,
  TagRecord,
} from '@/types/api.types';

export const usePersonasStore = defineStore('personas', () => {
  const personas = ref<PersonaRecord[]>([]);
  const isLoading = ref(false);

  async function loadPersonas(): Promise<PersonaRecord[]> {
    isLoading.value = true;
    try {
      const response = await personasApi.list();
      personas.value = response.items;
      return response.items;
    } finally {
      isLoading.value = false;
    }
  }

  async function createPersona(payload: PersonaPayload): Promise<PersonaRecord> {
    const created = await personasApi.create(payload);
    personas.value.unshift(created);
    return created;
  }

  async function updatePersona(
    personaId: string,
    payload: Partial<PersonaPayload>,
  ): Promise<PersonaRecord> {
    const updated = await personasApi.update(personaId, payload);
    const index = personas.value.findIndex((entry) => entry.id === personaId);
    if (index !== -1) personas.value[index] = updated;
    return updated;
  }

  async function deletePersona(personaId: string): Promise<void> {
    await personasApi.remove(personaId);
    personas.value = personas.value.filter((entry) => entry.id !== personaId);
  }

  return {
    personas,
    isLoading,
    loadPersonas,
    createPersona,
    updatePersona,
    deletePersona,
  };
});

export const useTagsStore = defineStore('tags', () => {
  const tags = ref<TagRecord[]>([]);

  async function loadTags(search?: string): Promise<TagRecord[]> {
    const response = await tagsApi.list(search);
    tags.value = response.items;
    return response.items;
  }

  async function createTag(name: string, slug?: string): Promise<TagRecord> {
    const created = await tagsApi.create(name, slug);
    tags.value.push(created);
    return created;
  }

  async function deleteTag(tagId: string): Promise<void> {
    await tagsApi.remove(tagId);
    tags.value = tags.value.filter((entry) => entry.id !== tagId);
  }

  return { tags, loadTags, createTag, deleteTag };
});

export const useCharactersStore = defineStore('characters', () => {
  const characters = ref<CharacterRecord[]>([]);
  const paginationMeta = ref<PaginationMeta>({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 1,
  });
  const activeCharacter = ref<CharacterRecord | null>(null);
  const activeLorebookEntries = ref<LorebookEntryRecord[]>([]);
  const isLoading = ref(false);

  async function loadCharacters(params: ListCharactersParams = {}): Promise<void> {
    isLoading.value = true;
    try {
      const response = await charactersApi.list(params);
      characters.value = response.items;
      paginationMeta.value = response.meta;
    } finally {
      isLoading.value = false;
    }
  }

  async function loadCharacterDetail(characterId: string): Promise<CharacterRecord> {
    isLoading.value = true;
    try {
      const record = await charactersApi.get(characterId);
      activeCharacter.value = record;
      return record;
    } finally {
      isLoading.value = false;
    }
  }

  async function createCharacter(payload: SaveCharacterPayload): Promise<CharacterRecord> {
    const created = await charactersApi.create(payload);
    activeCharacter.value = created;
    return created;
  }

  async function updateCharacter(
    characterId: string,
    payload: Partial<SaveCharacterPayload>,
  ): Promise<CharacterRecord> {
    const updated = await charactersApi.update(characterId, payload);
    activeCharacter.value = updated;
    return updated;
  }

  async function archiveCharacter(characterId: string): Promise<void> {
    await charactersApi.archive(characterId);
    if (activeCharacter.value?.id === characterId) {
      activeCharacter.value = { ...activeCharacter.value, status: 'archived' };
    }
    characters.value = characters.value.map((entry) =>
      entry.id === characterId ? { ...entry, status: 'archived' } : entry,
    );
  }

  async function restoreCharacter(characterId: string): Promise<void> {
    await charactersApi.restore(characterId);
    if (activeCharacter.value?.id === characterId) {
      activeCharacter.value = { ...activeCharacter.value, status: 'active' };
    }
    characters.value = characters.value.map((entry) =>
      entry.id === characterId ? { ...entry, status: 'active' } : entry,
    );
  }

  async function loadLorebook(characterId: string): Promise<LorebookEntryRecord[]> {
    const response = await charactersApi.listLorebook(characterId);
    activeLorebookEntries.value = response.items;
    return response.items;
  }

  async function createLorebookEntry(
    characterId: string,
    payload: LorebookEntryPayload,
  ): Promise<LorebookEntryRecord> {
    const created = await charactersApi.createLorebookEntry(characterId, payload);
    activeLorebookEntries.value.push(created);
    return created;
  }

  async function updateLorebookEntry(
    characterId: string,
    entryId: string,
    payload: Partial<LorebookEntryPayload>,
  ): Promise<LorebookEntryRecord> {
    const updated = await charactersApi.updateLorebookEntry(characterId, entryId, payload);
    const index = activeLorebookEntries.value.findIndex((entry) => entry.id === entryId);
    if (index !== -1) activeLorebookEntries.value[index] = updated;
    return updated;
  }

  async function deleteLorebookEntry(characterId: string, entryId: string): Promise<void> {
    await charactersApi.deleteLorebookEntry(characterId, entryId);
    activeLorebookEntries.value = activeLorebookEntries.value.filter(
      (entry) => entry.id !== entryId,
    );
  }

  return {
    characters,
    paginationMeta,
    activeCharacter,
    activeLorebookEntries,
    isLoading,
    loadCharacters,
    loadCharacterDetail,
    createCharacter,
    updateCharacter,
    archiveCharacter,
    restoreCharacter,
    loadLorebook,
    createLorebookEntry,
    updateLorebookEntry,
    deleteLorebookEntry,
  };
});
