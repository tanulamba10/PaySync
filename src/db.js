const { Pool } = require('pg');

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL || 'postgres://paysync:paysync@localhost:5432/paysync',
});

module.exports = pool;

// Run directly: `node src/db.js` -> connection check
if (require.main === module) {
  pool
    .query('SELECT 1')
    .then((res) => console.log('rows:', res.rows))
    .catch((err) => console.error('DB error:', err.message))
    .finally(() => pool.end());
}
