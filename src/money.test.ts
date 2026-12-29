import { describe, it, expect } from 'vitest';
import { paise } from './money';

describe('paise', () => {
  it('accepts whole positive amounts', () => {
    expect(paise(500)).toBe(500n);
  });
  it('rejects floats (no fractional paise)', () => {
    expect(() => paise(10.5)).toThrow();
  });
  it('rejects zero and negatives', () => {
    expect(() => paise(0)).toThrow();
    expect(() => paise(-1)).toThrow();
  });
});
