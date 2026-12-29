import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';

async function getHealth(checkDb: () => Promise<void>) {
  const server = createApp(checkDb).listen(0);
  const { port } = server.address() as AddressInfo;
  try {
    const res = await fetch(`http://localhost:${port}/health`);
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

describe('GET /health', () => {
  it('is ok when the database answers', async () => {
    expect(await getHealth(async () => {})).toEqual({ status: 200, body: { status: 'ok', db: 'up' } });
  });

  it('returns 503 when the database is down', async () => {
    const res = await getHealth(async () => {
      throw new Error('down');
    });
    expect(res).toEqual({ status: 503, body: { status: 'error', db: 'down' } });
  });
});
