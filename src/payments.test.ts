import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app';
import type { PaymentProvider } from './provider';
import { createTestDb } from './testDb';

let db: Pool;
let drop: () => Promise<void>;
let server: Server;
let url: string;

let pspCalls = 0;
let pspDown = false;
const provider: PaymentProvider = {
  async createOrder({ paymentId }) {
    pspCalls += 1;
    if (pspDown) throw new Error('timeout');
    return { providerOrderId: `order_${paymentId}` };
  },
};

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
  server = createApp(async () => {}, { db, provider }).listen(0);
  url = `http://localhost:${(server.address() as AddressInfo).port}/payments`;
});
afterAll(async () => {
  server.close();
  await drop();
});

async function post(key: string | null, body: object) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const order = (orderId: string, amount = 50000) => ({ order_id: orderId, amount, currency: 'INR' });

describe('POST /payments', () => {
  it('S1: the same request twice returns the first result and calls the PSP once', async () => {
    const before = pspCalls;
    const first = await post('k1', order('o1'));
    const second = await post('k1', order('o1'));

    expect(first.status).toBe(201);
    expect(second).toEqual(first);
    expect(pspCalls - before).toBe(1);
  });

  it('S1: two identical requests at the same moment charge once', async () => {
    const before = pspCalls;
    const results = await Promise.all([post('k-race', order('o-race')), post('k-race', order('o-race'))]);

    expect(results.some((r) => r.status === 201)).toBe(true);
    expect(pspCalls - before).toBe(1);
  });

  it('S2: same key with a different body is rejected', async () => {
    await post('k2', order('o2'));
    expect((await post('k2', order('o2', 99900))).status).toBe(422);
  });

  it('S15: a second key for the same order is rejected without calling the PSP', async () => {
    await post('tab-1', order('o15'));
    const before = pspCalls;

    expect((await post('tab-2', order('o15'))).status).toBe(409);
    expect(pspCalls).toBe(before);
  });

  it('S3: a PSP timeout leaves the payment unknown, not failed', async () => {
    pspDown = true;
    const res = await post('k3', order('o3'));
    pspDown = false;

    expect(res.status).toBe(202);
    expect(res.body.state).toBe('unknown');
    expect((await post('k3-again', order('o3'))).status).toBe(409);
  });

  it.each([
    ['no key', null, order('bad')],
    ['fraction of a paisa', 'b1', order('bad', 500.5)],
    ['negative amount', 'b2', order('bad', -100)],
    ['amount as text', 'b3', { order_id: 'bad', amount: '500', currency: 'INR' }],
    ['other currency', 'b4', { order_id: 'bad', amount: 500, currency: 'USD' }],
  ])('rejects %s', async (_name, key, body) => {
    expect((await post(key, body)).status).toBe(400);
  });

  it('GET returns the payment with its history', async () => {
    const created = await post('k-get', order('o-get'));
    const res = await fetch(`${url}/${created.body.id}`);
    const body = (await res.json()) as { history: { action: string }[] };

    expect(body.history.map((h) => h.action)).toEqual(['payment_created', 'provider_order_saved']);
    expect((await fetch(`${url}/not-an-id`)).status).toBe(404);
  });
});
