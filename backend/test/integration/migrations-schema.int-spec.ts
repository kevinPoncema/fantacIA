import type { DataSource } from 'typeorm';
import { createTestDataSource } from '../helpers/database-reset.helper';

const EXPECTED_TABLES = [
  'users',
  'sessions',
  'ai_credentials',
  'personas',
  'tags',
  'characters',
  'character_tags',
  'lorebook_entries',
  'chats',
  'chat_characters',
  'messages',
  'memory_summaries',
  'game_states',
] as const;

describe('Migrations and PostgreSQL schema invariants (integration)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = createTestDataSource();
    await dataSource.initialize();
  });

  afterAll(async () => {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  });

  async function listPublicTables(): Promise<string[]> {
    const rows = (await dataSource.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'migrations' ORDER BY tablename`,
    )) as Array<{ tablename: string }>;
    return rows.map((row) => row.tablename);
  }

  it('I-MIG-01: runs migration:run -> migration:revert -> migration:run cleanly on empty DB creating all 13 tables', async () => {
    await dataSource.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');

    await dataSource.runMigrations();
    const afterFirstRun = await listPublicTables();
    for (const tableName of EXPECTED_TABLES) {
      expect(afterFirstRun).toContain(tableName);
    }
    expect(afterFirstRun).toHaveLength(EXPECTED_TABLES.length);

    await dataSource.undoLastMigration();
    const afterRevert = await listPublicTables();
    expect(afterRevert).toEqual([]);

    await dataSource.runMigrations();
    const afterSecondRun = await listPublicTables();
    expect(afterSecondRun).toHaveLength(EXPECTED_TABLES.length);
  });

  it('I-MIG-02: enforces CHECK constraints on messages, chats, memory_summaries, and domain enums', async () => {
    const [user] = (await dataSource.query(
      `INSERT INTO users (username, email, password_hash) VALUES ('mig_u1', 'mig_u1@test.local', 'hash') RETURNING id`,
    )) as Array<{ id: string }>;

    const [chat] = (await dataSource.query(
      `INSERT INTO chats (user_id, mode, active_provider, active_model_key) VALUES ($1, 'standard_chat', 'ollama', 'qwen-9b-local') RETURNING id`,
      [user.id],
    )) as Array<{ id: string }>;

    await expect(
      dataSource.query(
        `INSERT INTO messages (chat_id, sequence, sender_role, content) VALUES ($1, 0, 'user', 'bad seq')`,
        [chat.id],
      ),
    ).rejects.toThrow();

    await expect(
      dataSource.query(
        `INSERT INTO messages (chat_id, sequence, sender_role, content, prompt_tokens) VALUES ($1, 1, 'user', 'neg tokens', -1)`,
        [chat.id],
      ),
    ).rejects.toThrow();

    await expect(
      dataSource.query(
        `INSERT INTO messages (chat_id, sequence, sender_role, content, estimated_cost_usd) VALUES ($1, 2, 'assistant', 'neg cost', -0.1)`,
        [chat.id],
      ),
    ).rejects.toThrow();

    await expect(
      dataSource.query(
        `INSERT INTO chats (user_id, mode, active_provider, active_model_key, max_output_tokens) VALUES ($1, 'standard_chat', 'ollama', 'qwen-9b-local', 0)`,
        [user.id],
      ),
    ).rejects.toThrow();

    await expect(
      dataSource.query(
        `INSERT INTO chats (user_id, mode, active_provider, active_model_key) VALUES ($1, 'invalid_mode', 'ollama', 'qwen-9b-local')`,
        [user.id],
      ),
    ).rejects.toThrow();

    await expect(
      dataSource.query(
        `INSERT INTO memory_summaries (chat_id, summary_text, start_sequence, end_sequence) VALUES ($1, 'bad range', 10, 5)`,
        [chat.id],
      ),
    ).rejects.toThrow();
  });

  it('I-MIG-03: enforces ON DELETE CASCADE, RESTRICT, and SET NULL referential policies', async () => {
    const [owner] = (await dataSource.query(
      `INSERT INTO users (username, email, password_hash) VALUES ('rel_owner', 'rel_owner@test.local', 'hash') RETURNING id`,
    )) as Array<{ id: string }>;

    const [persona] = (await dataSource.query(
      `INSERT INTO personas (user_id, name, description) VALUES ($1, 'Kael', 'Explorador') RETURNING id`,
      [owner.id],
    )) as Array<{ id: string }>;

    const [character] = (await dataSource.query(
      `INSERT INTO characters (creator_id, name, introduction, personality, welcome_message, avatar_reference) VALUES ($1, 'Lyra', 'Intro', 'Pers', 'Hola', 'https://cdn.test/a.png') RETURNING id`,
      [owner.id],
    )) as Array<{ id: string }>;

    await dataSource.query(
      `INSERT INTO lorebook_entries (character_id, title, content) VALUES ($1, 'Regla', 'Contenido')`,
      [character.id],
    );

    const [chat] = (await dataSource.query(
      `INSERT INTO chats (user_id, persona_id, persona_snapshot, mode, active_provider, active_model_key) VALUES ($1, $2, 'Nombre: Kael.', 'standard_chat', 'ollama', 'qwen-9b-local') RETURNING id`,
      [owner.id, persona.id],
    )) as Array<{ id: string }>;

    const [chatChar] = (await dataSource.query(
      `INSERT INTO chat_characters (chat_id, character_id, role_in_chat) VALUES ($1, $2, 'primary') RETURNING id`,
      [chat.id, character.id],
    )) as Array<{ id: string }>;

    await dataSource.query(
      `INSERT INTO messages (chat_id, chat_character_id, sequence, sender_role, content) VALUES ($1, $2, 1, 'assistant', 'Hola')`,
      [chat.id, chatChar.id],
    );

    // Deleting persona sets chats.persona_id = NULL while keeping persona_snapshot
    await dataSource.query(`DELETE FROM personas WHERE id = $1`, [persona.id]);
    const [chatAfterPersonaDelete] = (await dataSource.query(
      `SELECT persona_id, persona_snapshot FROM chats WHERE id = $1`,
      [chat.id],
    )) as Array<{ persona_id: string | null; persona_snapshot: string | null }>;
    expect(chatAfterPersonaDelete.persona_id).toBeNull();
    expect(chatAfterPersonaDelete.persona_snapshot).toBe('Nombre: Kael.');

    // characters -> chat_characters is RESTRICT
    await expect(
      dataSource.query(`DELETE FROM characters WHERE id = $1`, [character.id]),
    ).rejects.toThrow();

    // users -> characters is RESTRICT
    await expect(
      dataSource.query(`DELETE FROM users WHERE id = $1`, [owner.id]),
    ).rejects.toThrow();

    // chat_characters -> messages.chat_character_id is SET NULL
    await dataSource.query(`DELETE FROM chat_characters WHERE id = $1`, [
      chatChar.id,
    ]);
    const [msgAfterUnlink] = (await dataSource.query(
      `SELECT chat_character_id FROM messages WHERE chat_id = $1`,
      [chat.id],
    )) as Array<{ chat_character_id: string | null }>;
    expect(msgAfterUnlink.chat_character_id).toBeNull();

    // Now deleting character cascades lorebook_entries
    await dataSource.query(`DELETE FROM characters WHERE id = $1`, [
      character.id,
    ]);
    const remainingLore = (await dataSource.query(
      `SELECT id FROM lorebook_entries WHERE character_id = $1`,
      [character.id],
    )) as Array<{ id: string }>;
    expect(remainingLore).toHaveLength(0);

    // Deleting user cascades chats, sessions, ai_credentials
    await dataSource.query(
      `INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, 'tok_hash_1', now() + interval '1 day')`,
      [owner.id],
    );
    await dataSource.query(
      `INSERT INTO ai_credentials (user_id, provider) VALUES ($1, 'ollama')`,
      [owner.id],
    );
    await dataSource.query(`DELETE FROM users WHERE id = $1`, [owner.id]);

    const remainingChats = (await dataSource.query(
      `SELECT id FROM chats WHERE id = $1`,
      [chat.id],
    )) as Array<{ id: string }>;
    expect(remainingChats).toHaveLength(0);
  });
});
