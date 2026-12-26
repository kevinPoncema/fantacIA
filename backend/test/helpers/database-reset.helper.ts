import { resolve } from 'node:path';
import { DataSource } from 'typeorm';

const ALL_APPLICATION_TABLES = [
  'game_states',
  'memory_summaries',
  'messages',
  'chat_characters',
  'chats',
  'lorebook_entries',
  'character_tags',
  'characters',
  'tags',
  'personas',
  'ai_credentials',
  'sessions',
  'users',
] as const;

export function createTestDataSource(): DataSource {
  return new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? '5432'),
    username: process.env.POSTGRES_USER ?? 'fantacia_test',
    password: process.env.POSTGRES_PASSWORD ?? 'test_postgres_password_123',
    database: process.env.POSTGRES_DB ?? 'fantacia_test',
    uuidExtension: 'pgcrypto',
    entities: [resolve(__dirname, '../../src/**/*.entity{.ts,.js}')],
    migrations: [resolve(__dirname, '../../src/database/migrations/*{.ts,.js}')],
    synchronize: false,
  });
}

export async function ensureTestMigrationsApplied(
  dataSource: DataSource,
): Promise<void> {
  await dataSource.runMigrations();
}

export async function truncateAllTestTables(
  dataSource: DataSource,
): Promise<void> {
  const quotedTables = ALL_APPLICATION_TABLES.map(
    (tableName) => `"${tableName}"`,
  ).join(', ');
  await dataSource.query(
    `TRUNCATE TABLE ${quotedTables} RESTART IDENTITY CASCADE`,
  );
}
