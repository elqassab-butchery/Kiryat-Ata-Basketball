import { env } from '../env';
import { ApiError } from './http';

/**
 * Normalises a phone number typed by a parent into E.164.
 *
 * Accepts the shapes people actually type in Israel:
 *   050-610-1532, 0506101532, 972506101532, +972 50 610 1532
 * and returns +972506101532.
 */
export function normalizePhone(input: string, countryCode = env.DEFAULT_COUNTRY_CODE): string {
  const cleaned = String(input ?? '').replace(/[\s\-().]/g, '');
  if (!cleaned) throw ApiError.badRequest('phone_required');

  const cc = countryCode.replace(/\D/g, ''); // "972"

  let digits: string;
  if (cleaned.startsWith('+')) {
    digits = cleaned.slice(1).replace(/\D/g, '');
  } else {
    digits = cleaned.replace(/\D/g, '');
    if (digits.startsWith('0')) {
      // Local format: drop the trunk 0 and prepend the country code.
      digits = cc + digits.slice(1);
    } else if (!digits.startsWith(cc)) {
      digits = cc + digits;
    }
  }

  if (digits.length < 9 || digits.length > 15) {
    throw ApiError.badRequest('invalid_phone');
  }

  return `+${digits}`;
}

/**
 * A number a person typed: always an Israeli mobile of exactly ten digits,
 * 05XXXXXXXX (or the same number written +9725XXXXXXXX). Returns +9725XXXXXXXX.
 *
 * normalizePhone accepts anything from nine to fifteen digits, which is right
 * for numbers arriving from WhatsApp but let a mistyped login through: a
 * child's number was saved one digit short, could never receive a code, and
 * the real number stayed blocked behind it. Everything a person types —
 * signing in, signing up, a child's own number — goes through this instead.
 */
export function normalizeMobile(input: string): string {
  const cleaned = String(input ?? '').replace(/[\s\-().]/g, '');
  if (!cleaned) throw ApiError.badRequest('phone_required');
  if (/^05\d{8}$/.test(cleaned)) return `+972${cleaned.slice(1)}`;
  if (/^\+?9725\d{8}$/.test(cleaned)) return `+${cleaned.replace(/^\+/, '')}`;
  throw ApiError.badRequest('invalid_phone');
}

/// Formats an E.164 number back into the local shape for display: 050-610-1532.
export function formatLocalPhone(e164: string, countryCode = env.DEFAULT_COUNTRY_CODE): string {
  const cc = countryCode.replace(/\D/g, '');
  const digits = e164.replace(/\D/g, '');
  if (!digits.startsWith(cc)) return e164;
  const local = `0${digits.slice(cc.length)}`;
  if (local.length === 10) return `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}`;
  return local;
}

/// Masks a number for display in the OTP screen: +9725*****532.
export function maskPhone(e164: string): string {
  if (e164.length < 6) return e164;
  return `${e164.slice(0, 5)}${'*'.repeat(Math.max(0, e164.length - 8))}${e164.slice(-3)}`;
}

/**
 * A guardian account the club cannot actually reach.
 *
 * Children were imported from the club's own lists before any contact details
 * existed, each hanging off a stand-in account with an unusable
 * +9725000000NN number (see scripts/import-parents.ts). Such a child has, in
 * every sense the club cares about, no parent on file — which is what makes
 * them the ones to offer first when an admin links a child to a real family.
 *
 * The rule lives here so the importer, the linking screen and the API all
 * agree on it rather than each carrying its own copy of the pattern.
 */
export function isPlaceholderPhone(phone: string): boolean {
  return /^\+9725000000\d\d$/.test(phone);
}
