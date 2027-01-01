import express, { type Express } from 'express';
import type { Pool } from 'pg';
import { paymentsRouter } from './payments';
import type { PaymentProvider } from './provider';

const page = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>PaySync</title>
</head>
<body style="font-family: system-ui; max-width: 40rem; margin: 3rem auto; padding: 0 1rem">
  <h1>PaySync</h1>
  <p>Detect. Reconcile. Recover.</p>
  <p>Payment recovery and reconciliation engine. The failure-scenario demo is being built.</p>
  <p><a href="/health">Health check</a></p>
</body>
</html>`;

// The DB check is passed in, so tests can run without a real database.
export function createApp(
  checkDb: () => Promise<void>,
  payments?: { db: Pool; provider: PaymentProvider },
): Express {
  const app = express();
  app.use(express.json());

  if (payments) app.use('/payments', paymentsRouter(payments.db, payments.provider));

  app.get('/', (_req, res) => {
    res.type('html').send(page);
  });

  app.get('/health', async (_req, res) => {
    try {
      await checkDb();
      res.json({ status: 'ok', db: 'up' });
    } catch (err) {
      console.error('health check failed:', err);
      res.status(503).json({ status: 'error', db: 'down' });
    }
  });

  return app;
}
