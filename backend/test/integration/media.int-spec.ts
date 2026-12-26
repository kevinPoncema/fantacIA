import request from 'supertest';
import { buildCreateCharacterPayload } from '../fixtures/characters.fixture';
import { VALID_PNG_BYTES } from '../fixtures/sse-payloads.fixture';
import {
  configureOpenRouterKey,
  registerTestUser,
} from '../helpers/auth-session.helper';
import {
  createIntegrationTestApp,
  type TestAppContext,
} from '../helpers/test-app.factory';

describe('Media endpoints with S3_ENABLED=false (integration)', () => {
  let context: TestAppContext;

  beforeAll(async () => {
    context = await createIntegrationTestApp({
      envOverrides: { S3_ENABLED: 'false' },
    });
  });

  beforeEach(async () => {
    await context.resetDatabase();
  });

  afterAll(async () => {
    await context.close();
  });

  it('I-MED-01: rejects /upload, /generate-image, and /object with 403 s3_storage_disabled', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const uploadRes = await request(server)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .field('purpose', 'character_avatar')
      .attach('file', VALID_PNG_BYTES, {
        filename: 'avatar.png',
        contentType: 'image/png',
      })
      .expect(403);
    expect(uploadRes.body.error.code).toBe('s3_storage_disabled');

    const genRes = await request(server)
      .post('/api/media/generate-image')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        provider: 'openrouter',
        modelKey: 'image-gen-default',
        costAcknowledged: true,
        subjectPresentation: 'female',
        styleKey: 'flat_color_line_art',
      })
      .expect(403);
    expect(genRes.body.error.code).toBe('s3_storage_disabled');

    const objRes = await request(server)
      .get(
        `/api/media/object?path=${encodeURIComponent(`avatars/${user.user.id}/a.png`)}`,
      )
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(403);
    expect(objRes.body.error.code).toBe('s3_storage_disabled');
  });
});

describe('Media endpoints with S3_ENABLED=true (integration)', () => {
  let context: TestAppContext;

  beforeAll(async () => {
    context = await createIntegrationTestApp({
      envOverrides: {
        S3_ENABLED: 'true',
        MEDIA_MAX_UPLOAD_MB: '1',
      },
      withMockAiServer: true,
      withMockS3: true,
    });
  });

  beforeEach(async () => {
    await context.resetDatabase();
    context.mockAiServer?.reset();
    context.mockS3Client?.clear();
  });

  afterAll(async () => {
    await context.close();
  });

  it('I-MED-02 [REG-SEC-04]: uploads real PNG and serves it with private Cache-Control and X-Content-Type-Options: nosniff', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const uploadRes = await request(server)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .field('purpose', 'character_avatar')
      .attach('file', VALID_PNG_BYTES, {
        filename: 'lyra.png',
        contentType: 'image/png',
      })
      .expect(201);

    expect(uploadRes.body.avatarSource).toBe('s3_storage');
    expect(uploadRes.body.objectPath).toMatch(
      new RegExp(`^avatars/${user.user.id}/.+\\.png$`),
    );

    const fetchRes = await request(server)
      .get(uploadRes.body.url as string)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .expect(200);

    expect(fetchRes.headers['content-type']).toContain('image/png');
    expect(fetchRes.headers['cache-control']).toBe('private, max-age=3600');
    expect(fetchRes.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(fetchRes.body as Buffer).equals(VALID_PNG_BYTES)).toBe(
      true,
    );
  });

  it('I-MED-03: generates AI image with costAcknowledged=true via mocked OpenRouter and stores it in S3', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);
    await configureOpenRouterKey(context.app, user.accessToken);

    context.mockAiServer?.enqueueImageResponse({
      b64Json: VALID_PNG_BYTES.toString('base64'),
      mimeType: 'image/png',
      model: 'black-forest-labs/flux.2-pro',
      cost: '0.02000000',
    });

    const genRes = await request(server)
      .post('/api/media/generate-image')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        provider: 'openrouter',
        modelKey: 'image-gen-default',
        costAcknowledged: true,
        subjectPresentation: 'female',
        styleKey: 'flat_color_line_art',
        description: 'Armadura ligera de cuero oscuro.',
      })
      .expect(201);

    expect(genRes.body.avatarSource).toBe('ai_generated');
    expect(genRes.body.providerModelId).toBe('black-forest-labs/flux.2-pro');
    expect(genRes.body.estimatedCostUsd).toBe('0.02000000');
    expect(genRes.body.imageGenerationMeta.styleKey).toBe('flat_color_line_art');
    expect(
      context.mockS3Client?.getStoredObject(genRes.body.objectPath as string),
    ).toBeDefined();
  });

  it('I-MED-04 [REG-SEC-04]: rejects unacknowledged cost, spoofed MIME, and files exceeding MEDIA_MAX_UPLOAD_MB', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const noAck = await request(server)
      .post('/api/media/generate-image')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        provider: 'openrouter',
        modelKey: 'image-gen-default',
        costAcknowledged: false,
        subjectPresentation: 'male',
        styleKey: 'classic_bw_manga',
      })
      .expect(400);
    expect(noAck.body.error.code).toBe('cost_acknowledgement_required');

    const spoofed = await request(server)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .field('purpose', 'character_avatar')
      .attach('file', Buffer.from('<html>evil</html>'), {
        filename: 'fake.png',
        contentType: 'image/png',
      })
      .expect(415);
    expect(spoofed.body.error.code).toBe('unsupported_media_type');

    const oversizedBuffer = Buffer.concat([
      VALID_PNG_BYTES,
      Buffer.alloc(1_200_000),
    ]);
    const tooLarge = await request(server)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .field('purpose', 'character_avatar')
      .attach('file', oversizedBuffer, {
        filename: 'huge.png',
        contentType: 'image/png',
      })
      .expect(413);
    expect(tooLarge.body.error.code).toBe('file_too_large');
  });

  it('I-MED-05: blocks path traversal and disallowed prefixes on GET /api/media/object', async () => {
    const server = context.app.getHttpServer();
    const user = await registerTestUser(context.app);

    const badPaths = [
      '../secret',
      'avatars/../x.png',
      '/etc/passwd',
      'other/a.png',
    ];
    for (const badPath of badPaths) {
      const res = await request(server)
        .get(`/api/media/object?path=${encodeURIComponent(badPath)}`)
        .set('Authorization', `Bearer ${user.accessToken}`)
        .expect(403);
      expect(res.body.error.code).toBe('invalid_object_path');
    }
  });

  it('I-MED-06 [REG-SEC-01]: blocks IDOR on foreign references and private character avatars while allowing public character avatars', async () => {
    const server = context.app.getHttpServer();
    const userA = await registerTestUser(context.app);
    const userB = await registerTestUser(context.app);
    await configureOpenRouterKey(context.app, userB.accessToken);

    const refUpload = await request(server)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .field('purpose', 'character_reference')
      .attach('file', VALID_PNG_BYTES, {
        filename: 'ref.png',
        contentType: 'image/png',
      })
      .expect(201);
    const privateAvatarUpload = await request(server)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .field('purpose', 'character_avatar')
      .attach('file', VALID_PNG_BYTES, {
        filename: 'priv.png',
        contentType: 'image/png',
      })
      .expect(201);
    const publicAvatarUpload = await request(server)
      .post('/api/media/upload')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .field('purpose', 'character_avatar')
      .attach('file', VALID_PNG_BYTES, {
        filename: 'pub.png',
        contentType: 'image/png',
      })
      .expect(201);

    await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          name: 'Privado A',
          visibility: 'private',
          avatarSource: 's3_storage',
          avatarReference: privateAvatarUpload.body.objectPath,
        }),
      )
      .expect(201);

    await request(server)
      .post('/api/characters')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send(
        buildCreateCharacterPayload({
          name: 'Público A',
          visibility: 'public',
          avatarSource: 's3_storage',
          avatarReference: publicAvatarUpload.body.objectPath,
        }),
      )
      .expect(201);

    await request(server)
      .get(refUpload.body.url as string)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(403);

    await request(server)
      .get(privateAvatarUpload.body.url as string)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(403);

    await request(server)
      .post('/api/media/generate-image')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({
        provider: 'openrouter',
        modelKey: 'image-gen-default',
        costAcknowledged: true,
        subjectPresentation: 'female',
        styleKey: 'flat_color_line_art',
        referenceImageReference: refUpload.body.objectPath,
      })
      .expect(403);

    await request(server)
      .get(publicAvatarUpload.body.url as string)
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .expect(200);
  });
});
