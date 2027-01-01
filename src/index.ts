import { createApp } from './app';
import { applySchema, pool } from './db';
import { fakeProvider } from './provider';

const port = Number(process.env.PORT ?? 3000);

const app = createApp(
  async () => {
    await pool.query('SELECT 1');
  },
  { db: pool, provider: fakeProvider },
);

applySchema(pool)
  .then(() => {
    app.listen(port, () => {
      console.log(`PaySync listening on port ${port}`);
    });
  })
  .catch((err: unknown) => {
    console.error('could not apply schema:', err);
    process.exit(1);
  });
