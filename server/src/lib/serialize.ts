import { Prisma } from '@prisma/client';

/**
 * Prisma returns money columns as Decimal objects, which serialise to strings.
 * The client wants plain numbers, so every response goes through this walker.
 * Dates become ISO strings, which is what JSON.stringify would do anyway.
 */
export function serialize<T>(value: T): unknown {
  if (value === null || value === undefined) return value;

  if (Prisma.Decimal.isDecimal(value)) {
    return (value as unknown as Prisma.Decimal).toNumber();
  }

  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) return value.map(serialize);

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = serialize(val);
    }
    return out;
  }

  return value;
}

/// Converts a Decimal | number | string to a plain number.
export function toNumber(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Number(value);
  return value.toNumber();
}

/// Rounds to 2 decimals — money should never carry float noise into the DB.
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
