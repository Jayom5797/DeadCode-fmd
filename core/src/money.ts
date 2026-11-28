import { DomainError } from './errors';

/** Integer amount in paise (1 rupee = 100 paise). Never a float. */
export type Paise = number;

/** Integer basis points: 1800 = 18%. */
export type BasisPoints = number;

const BP_DENOMINATOR = 10_000n;

export function assertPaise(value: number, label = 'amount'): Paise {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DomainError('INVALID_AMOUNT', `${label} must be a non-negative integer number of paise`, { label, value });
  }
  return value;
}

/** Converts a rupee value with at most 2 decimals to paise. Rejects anything with more precision. */
export function rupeesToPaise(rupees: number): Paise {
  const p = Math.round(rupees * 100);
  if (!Number.isFinite(rupees) || Math.abs(rupees * 100 - p) > 1e-6) {
    throw new DomainError('INVALID_AMOUNT', 'Rupee amount must have at most 2 decimal places', { rupees });
  }
  return assertPaise(p, 'rupees');
}

/**
 * amount × bp / 10000, rounded half-up to the nearest paisa.
 * BigInt avoids precision loss on large amounts.
 */
export function applyBasisPoints(amount: Paise, bp: BasisPoints): Paise {
  assertPaise(amount);
  if (!Number.isSafeInteger(bp) || bp < 0) throw new DomainError('UNSUPPORTED_RATE', 'Rate must be non-negative integer basis points', { bp });
  const scaled = BigInt(amount) * BigInt(bp) * 2n + BP_DENOMINATOR;
  return Number(scaled / (BP_DENOMINATOR * 2n));
}

/**
 * Removes tax from a tax-inclusive amount: amount × 10000 / (10000 + bp), rounded half-up.
 */
export function removeBasisPoints(inclusive: Paise, bp: BasisPoints): Paise {
  assertPaise(inclusive);
  const denom = BP_DENOMINATOR + BigInt(bp);
  return Number((BigInt(inclusive) * BP_DENOMINATOR * 2n + denom) / (denom * 2n));
}

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });

export function formatInr(amount: Paise): string {
  return INR.format(assertPaise(amount) / 100);
}
