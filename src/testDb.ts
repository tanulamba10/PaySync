import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { applySchema, connectionString } from './db';

// Each test file gets its own empty Postgres schema, so tests never touch dev data.
export async function createTestDb(): Promise<{ db: Pool; drop: () => Promise<void> }> {
  const name = `test_${randomUUID().replaceAll('-', '')}`;
  const db = new Pool({ connectionString, options: `-c search_path=${name}` });
  await db.query(`CREATE SCHEMA ${name}`);
  await applySchema(db);
  return {
    db,
    drop: async () => {
      await db.query(`DROP SCHEMA ${name} CASCADE`);
      await db.end();
    },
  };
}
