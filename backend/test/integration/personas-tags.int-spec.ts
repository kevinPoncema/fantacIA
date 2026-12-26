import request from 'supertest';
import { buildCreateCharacterPayload } from '../fixtures/characters.fixture';
import { registerTestUser } from '../helpers/auth-session.helper';
import {
  createIntegrationTestApp,
  type TestAppContext,
} from '../helpers/test-app.factory';

describe('Personas and Tags endpoints (integration)', () => {
  let context: TestAppContext;

  beforeAll(async () => {
    context = await createIntegrationTestApp();
  });

  beforeEach(async () => {
    await context.resetDatabase();
  });

  afterAll(async () => {
    await context.close();
  });

  it('I-PER-01: runs Persona CRUD and preserves chat.personaSnapshot with persona_id=NULL after persona deletion', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const createdPersona = await request(server)
      .post('/api/personas')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        name: 'Kael',
        pronouns: 'él',
        description: 'Explorador taciturno.',
      })
      .expect(201);
    const personaId = createdPersona.body.id as string;

    const characterRes = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(buildCreateCharacterPayload())
      .expect(201);

    const chatRes = await request(server)
      .post('/api/character-chat/chats')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        title: 'Con Persona',
        characterIds: [characterRes.body.id],
        personaId,
        activeProvider: 'ollama',
        activeModelKey: 'qwen-9b-local',
      })
      .expect(201);
    const chatId = chatRes.body.id as string;
    const frozenSnapshot = chatRes.body.personaSnapshot as string;
    expect(frozenSnapshot).toContain('Nombre: Kael (él)');

    await request(server)
      .patch(`/api/personas/${personaId}`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ name: 'Kael Editado' })
      .expect(200);

    await request(server)
      .delete(`/api/personas/${personaId}`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(204);

    const chatAfterDelete = await request(server)
      .get(`/api/chats/${chatId}`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(chatAfterDelete.body.personaId).toBeNull();
    expect(chatAfterDelete.body.personaSnapshot).toBe(frozenSnapshot);
  });

  it('I-PER-02: blocks IDOR on GET/PATCH/DELETE /api/personas/:personaId returning 404 persona_not_found', async () => {
    const server = context.app.getHttpServer();
    const userA = await registerTestUser(context.app);
    const userB = await registerTestUser(context.app);

    const personaA = await request(server)
      .post('/api/personas')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ name: 'Privada' })
      .expect(201);

    const getRes = await request(server)
      .get(`/api/personas/${personaA.body.id as string}`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(404);
    expect(getRes.body.error.code).toBe('persona_not_found');

    const patchRes = await request(server)
      .patch(`/api/personas/${personaA.body.id as string}`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({ name: 'Hack' })
      .expect(404);
    expect(patchRes.body.error.code).toBe('persona_not_found');

    const delRes = await request(server)
      .delete(`/api/personas/${personaA.body.id as string}`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(404);
    expect(delRes.body.error.code).toBe('persona_not_found');
  });

  it('I-TAG-01: creates, filters, associates tags with characters, filters characters by tag slugs, and deletes tags', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const tag1 = await request(server)
      .post('/api/tags')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ name: 'Fantasía Oscura' })
      .expect(201);
    expect(tag1.body.slug).toBe('fantasia-oscura');

    const tag2 = await request(server)
      .post('/api/tags')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({ name: 'Misterio', slug: 'misterio' })
      .expect(201);

    const searchedTags = await request(server)
      .get('/api/tags?search=oscura')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(searchedTags.body.items).toHaveLength(1);

    await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          name: 'Con Ambos Tags',
          tagIds: [tag1.body.id, tag2.body.id],
        }),
      )
      .expect(201);

    const filteredChars = await request(server)
      .get('/api/characters?tag=fantasia-oscura,misterio')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);
    expect(filteredChars.body.items).toHaveLength(1);

    await request(server)
      .delete(`/api/tags/${tag2.body.id as string}`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(204);
  });

  it('I-TAG-02 [REG-SEC-06]: handles concurrent POST /api/tags with identical slug returning 201 and 409 tag_slug_already_exists', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const [first, second] = await Promise.all([
      request(server)
        .post('/api/tags')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ name: 'Aventura Épica' }),
      request(server)
        .post('/api/tags')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ name: 'Aventura Épica' }),
    ]);

    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const conflict = first.status === 409 ? first : second;
    expect(conflict.body.error.code).toBe('tag_slug_already_exists');
  });
});
