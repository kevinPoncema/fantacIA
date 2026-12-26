import request from 'supertest';
import { buildCreateCharacterPayload } from '../fixtures/characters.fixture';
import { registerTestUser } from '../helpers/auth-session.helper';
import {
  createIntegrationTestApp,
  type TestAppContext,
} from '../helpers/test-app.factory';

describe('Characters and Lorebook endpoints (integration)', () => {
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

  it('I-CHR-01: supports public/private catalog scopes, logical archive, restore, and keeps archived characters intact in existing chats', async () => {
    const server = context.app.getHttpServer();
    const userA = await registerTestUser(context.app);
    const userB = await registerTestUser(context.app);

    const publicChar = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          name: 'Lyra Pública',
          visibility: 'public',
        }),
      )
      .expect(201);

    await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          name: 'Lyra Privada',
          visibility: 'private',
        }),
      )
      .expect(201);

    const userBCatalog = await request(server)
      .get('/api/characters?scope=all')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(200);
    expect(userBCatalog.body.items).toHaveLength(1);
    expect(userBCatalog.body.items[0].name).toBe('Lyra Pública');

    const existingChat = await request(server)
      .post('/api/character-chat/chats')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        characterIds: [publicChar.body.id],
        activeProvider: 'ollama',
        activeModelKey: 'qwen-9b-local',
      })
      .expect(201);

    const archived = await request(server)
      .delete(`/api/characters/${publicChar.body.id as string}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    expect(archived.body.status).toBe('archived');

    const activePublic = await request(server)
      .get('/api/characters?scope=public&status=active')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(200);
    expect(activePublic.body.items).toHaveLength(0);

    const mineArchived = await request(server)
      .get('/api/characters?scope=mine&status=archived')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    expect(mineArchived.body.items).toHaveLength(1);

    // Chat still reads the archived character cleanly
    const chatDetail = await request(server)
      .get(`/api/chats/${existingChat.body.id as string}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    expect(chatDetail.body.characters[0].status).toBe('archived');

    const restored = await request(server)
      .post(`/api/characters/${publicChar.body.id as string}/restore`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    expect(restored.body.status).toBe('active');
  });

  it('I-CHR-02: blocks IDOR on private characters and rejects edits/archives/lorebook mutations by non-creators', async () => {
    const server = context.app.getHttpServer();
    const userA = await registerTestUser(context.app);
    const userB = await registerTestUser(context.app);

    const privateChar = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send(buildCreateCharacterPayload({ visibility: 'private' }))
      .expect(201);

    const publicChar = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send(buildCreateCharacterPayload({ visibility: 'public' }))
      .expect(201);

    const readPrivate = await request(server)
      .get(`/api/characters/${privateChar.body.id as string}`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(403);
    expect(readPrivate.body.error.code).toBe('character_private');

    const linkPrivate = await request(server)
      .post('/api/character-chat/chats')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({
        characterIds: [privateChar.body.id],
        activeProvider: 'ollama',
        activeModelKey: 'qwen-9b-local',
      })
      .expect(403);
    expect(linkPrivate.body.error.code).toBe('character_private');

    const patchForeign = await request(server)
      .patch(`/api/characters/${publicChar.body.id as string}`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({ name: 'Hijacked' })
      .expect(403);
    expect(patchForeign.body.error.code).toBe('character_forbidden');

    const archiveForeign = await request(server)
      .delete(`/api/characters/${publicChar.body.id as string}`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(403);
    expect(archiveForeign.body.error.code).toBe('character_forbidden');

    const loreForeign = await request(server)
      .post(`/api/characters/${publicChar.body.id as string}/lorebook`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({ title: 'Hack', content: 'No permitido' })
      .expect(403);
    expect(loreForeign.body.error.code).toBe('character_forbidden');
  });

  it('I-CHR-03: rejects s3_storage and ai_generated avatarSource when S3_ENABLED=false', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const s3Attempt = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          avatarSource: 's3_storage',
          avatarReference: `avatars/${user.user.id}/pic.png`,
        }),
      )
      .expect(403);
    expect(s3Attempt.body.error.code).toBe('s3_storage_disabled');

    const aiAttempt = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          avatarSource: 'ai_generated',
          avatarReference: `avatars/${user.user.id}/gen.png`,
        }),
      )
      .expect(403);
    expect(aiAttempt.body.error.code).toBe('s3_storage_disabled');
  });

  it('I-LOR-01: runs full Lorebook CRUD for creator and allows public read ordered by priority DESC', async () => {
    const server = context.app.getHttpServer();
    const userA = await registerTestUser(context.app);
    const userB = await registerTestUser(context.app);

    const publicChar = await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send(buildCreateCharacterPayload({ visibility: 'public' }))
      .expect(201);
    const charId = publicChar.body.id as string;

    const low = await request(server)
      .post(`/api/characters/${charId}/lorebook`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        title: 'Regla Baja',
        content: 'Detalle menor',
        keywords: ['  clave ', 'clave', ''],
        priority: 5,
      })
      .expect(201);
    expect(low.body.keywords).toEqual(['clave']);

    const high = await request(server)
      .post(`/api/characters/${charId}/lorebook`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        title: 'Regla Alta',
        content: 'Detalle crítico',
        keywords: ['sello'],
        priority: 30,
      })
      .expect(201);

    const listedByOther = await request(server)
      .get(`/api/characters/${charId}/lorebook`)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(200);
    expect(
      (listedByOther.body.items as Array<{ title: string }>).map(
        (entry) => entry.title,
      ),
    ).toEqual(['Regla Alta', 'Regla Baja']);

    await request(server)
      .patch(`/api/characters/${charId}/lorebook/${high.body.id as string}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ isEnabled: false })
      .expect(200);

    await request(server)
      .delete(`/api/characters/${charId}/lorebook/${low.body.id as string}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(204);
  });
});
