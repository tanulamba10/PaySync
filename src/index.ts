import { createApp } from './app';
import { pool } from './db';

const port = Number(process.env.PORT ?? 3000);

const app = createApp(async () => {
  await pool.query('SELECT 1');
});

app.listen(port, () => {
  console.log(`PaySync listening on port ${port}`);
});
