/**
 * PAY-291 / PAY-299: read a stored value that must have a known format, such as
 * an SSN or an EIN, and keep it encrypted. decryptField passes unprefixed text
 * through, so the format check is what refuses a damaged value.
 */

import { decryptField, encryptField } from "./field-encryption.js";

export const EIN_FORMAT = /^\d{2}-?\d{7}$/;

/** The form encryptField writes for an SSN or an EIN, as the column checks accept it. */
export const CIPHERTEXT = /^enc:v1:[A-Za-z0-9_-]{50,}$/;

/** The nine digits of an EIN: two EINs are the same when these are. */
export function einDigits(ein: string): string {
  return ein.replace(/\D/g, "");
}

export interface OpenedValue {
  plain: string;
  /** Its own ciphertext, or a legacy plain-text value encrypted now. */
  ciphertext: string;
}

/** The stored value and its ciphertext; null when it does not decrypt or lacks the format. */
export function openStored(stored: string, format: RegExp, key: string): OpenedValue | null {
  let plain: string;
  try {
    plain = decryptField(stored, key);
  } catch {
    return null;
  }
  if (!format.test(plain)) return null;
  return { plain, ciphertext: CIPHERTEXT.test(stored) ? stored : encryptField(plain, key) };
}
