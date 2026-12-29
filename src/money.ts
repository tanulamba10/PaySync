// Money is always an integer number of paise (1 INR = 100 paise).
// "Branded" bigint: a plain number or bigint cannot be used as Paise by accident.
export type Paise = bigint & { readonly __brand: 'Paise' };

export function paise(value: bigint | number): Paise {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) {
    throw new Error(`Money must be a whole number of paise, got ${value}`);
  }
  const v = BigInt(value);
  if (v <= 0n) throw new Error(`Amount must be positive, got ${v}`);
  return v as Paise;
}
