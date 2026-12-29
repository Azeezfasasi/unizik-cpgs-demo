import 'server-only';
import crypto from 'crypto';

/** Letters and digits that cannot be mistaken for each other when read or typed (no 0/O, 1/I/L, U). */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

/** "REQ-26-8F3K9Q2M": quoted by the student; random, so it cannot be guessed. */
export function newRequestNo(now = new Date()) {
  const code = Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
  return `REQ-${String(now.getFullYear()).slice(2)}-${code}`;
}

/** "req 26 8f3k9q2m" → "REQ-26-8F3K9Q2M", or null when it cannot be one. */
export function normaliseRequestNo(input: string) {
  const m = input.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/^REQ(\d{2})([A-Z0-9]{8})$/);
  return m ? `REQ-${m[1]}-${m[2]}` : null;
}

/**
 * Reference sent to the gateway for one attempt. The prefix differs from the payment portal's
 * (UNZPAY), so the two can share a gateway account and still tell their transactions apart.
 */
export const newReference = () => `CPGSREQ${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
