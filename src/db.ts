import { Pool, types } from 'pg';

// Postgres BIGINT (type id 20) comes back as a string by default.
// Convert it to bigint at the DB boundary so money never becomes a float.
types.setTypeParser(20, (value) => BigInt(value));

export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL || 'postgres://paysync:paysync@localhost:5432/paysync',
});

// Run directly: `npm run db:check` -> connection check
if (require.main === module) {
  pool
    .query('SELECT 1')
    .then((res) => console.log('rows:', res.rows))
    .catch((err: Error) => console.error('DB error:', err.message))
    .finally(() => pool.end());
}
