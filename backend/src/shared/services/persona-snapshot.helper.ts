import type { Persona } from '../entities/persona.entity';

export function formatPersonaSnapshot(persona: Persona): string {
  const pronounsSegment = persona.pronouns ? ` (${persona.pronouns})` : '';
  const descriptionSegment = persona.description
    ? ` ${persona.description.trim()}`
    : '';
  return `Nombre: ${persona.name.trim()}${pronounsSegment}.${descriptionSegment}`;
}
