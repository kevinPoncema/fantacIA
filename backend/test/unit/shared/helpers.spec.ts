import { resolveAvatarUrl } from '../../../src/shared/services/avatar-url.helper';
import { formatPersonaSnapshot } from '../../../src/shared/services/persona-snapshot.helper';
import { normalizeSlug } from '../../../src/shared/services/slug.helper';
import { buildPersonaEntity } from '../../fixtures/characters.fixture';

describe('Shared pure helpers (avatar-url, slug, persona-snapshot)', () => {
  it('U-CHR-01: resolveAvatarUrl preserves external URLs and builds encoded relative object paths for S3/AI', () => {
    expect(
      resolveAvatarUrl('external_url', 'https://cdn.ejemplo.com/lyra.png'),
    ).toBe('https://cdn.ejemplo.com/lyra.png');

    expect(
      resolveAvatarUrl('s3_storage', 'avatars/user-1/lyra.webp'),
    ).toBe('/api/media/object?path=avatars%2Fuser-1%2Flyra.webp');

    expect(
      resolveAvatarUrl('ai_generated', 'avatars/user-1/gen-1.png'),
    ).toBe('/api/media/object?path=avatars%2Fuser-1%2Fgen-1.png');
  });

  it('U-TAG-01 & U-TAG-03: normalizeSlug strips diacritics, collapses separators, and returns empty string for pure symbols', () => {
    expect(normalizeSlug('Fantasía Oscura')).toBe('fantasia-oscura');
    expect(normalizeSlug('  Ciencia / Ficción 2026!  ')).toBe(
      'ciencia-ficcion-2026',
    );
    expect(normalizeSlug('!!!---???')).toBe('');
  });

  it('U-PER-01: formatPersonaSnapshot formats full and minimal Persona entities cleanly', () => {
    expect(formatPersonaSnapshot(buildPersonaEntity())).toBe(
      'Nombre: Kael (él). Explorador taciturno que lleva un mapa incompleto.',
    );

    expect(
      formatPersonaSnapshot(
        buildPersonaEntity({
          name: '  Aelin  ',
          pronouns: null,
          description: null,
        }),
      ),
    ).toBe('Nombre: Aelin.');
  });
});
