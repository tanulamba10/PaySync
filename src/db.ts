import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool, types, type PoolClient } from 'pg';

// Postgres BIGINT (type id 20) comes back as a string by default.
// Convert it to bigint at the DB boundary so money never becomes a float.
types.setTypeParser(20, (value) => BigInt(value));

export const connectionString =
  process.env.DATABASE_URL || 'postgres://paysync:paysync@localhost:5432/paysync';

export const pool = new Pool({ connectionString });

// '../src' resolves from both src (tsx, tests) and dist (production build).
export async function applySchema(db: Pool): Promise<void> {
  await db.query(readFileSync(join(__dirname, '../src/schema.sql'), 'utf8'));
}

// All of `work` is saved, or none of it.
export async function withTransaction<T>(db: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Run directly: `npm run db:check` -> connection check
if (require.main === module) {
  pool
    .query('SELECT 1')
    .then((res) => console.log('rows:', res.rows))
    .catch((err: Error) => console.error('DB error:', err.message))
    .finally(() => pool.end());
}
