import { randomUUID } from 'node:crypto';
import type { Paise } from './money';

// The adapter: PaySync only talks to a PSP through this.
export interface PaymentProvider {
  createOrder(input: { paymentId: string; amount: Paise }): Promise<{ providerOrderId: string }>;
}

// Stand-in until the HTTP simulator (spec 2).
export const fakeProvider: PaymentProvider = {
  async createOrder() {
    return { providerOrderId: `fake_order_${randomUUID()}` };
  },
};
