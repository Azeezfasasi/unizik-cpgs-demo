import 'server-only';
import crypto from 'crypto';

/**
 * Encryption for gateway keys saved in Settings (AES-256-GCM). The key comes from
 * SETTINGS_ENCRYPTION_KEY, or is derived from AUTH_SECRET when that is not set. Changing the key
 * makes saved gateway keys unreadable: they must then be entered again under Document requests → Fees and gateways.
 */
function key() {
  const own = process.env.SETTINGS_ENCRYPTION_KEY;
  const base = own && own.length >= 32 ? own : process.env.AUTH_SECRET;
  if (!base || base.length < 32) throw new Error('Set SETTINGS_ENCRYPTION_KEY or AUTH_SECRET (32+ characters)');
  return Buffer.from(crypto.hkdfSync('sha256', base, 'cpgs-requests', 'settings-secrets', 32));
}

/** "v1.<iv>.<tag>.<ciphertext>" (base64url). */
export function seal(plain: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

/** The plain text, or undefined when it cannot be decrypted (e.g. the key changed). */
export function open(sealed: string | undefined | null): string | undefined {
  if (!sealed) return undefined;
  const [v, iv, tag, body] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !body) return undefined;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
  } catch {
    console.error('[settings] a saved gateway key could not be decrypted (encryption key changed?)');
    return undefined;
  }
}

/** "…a1B2" for showing which key is saved without revealing it. */
export const hint = (s?: string) => (s ? `…${s.slice(-4)}` : '');
