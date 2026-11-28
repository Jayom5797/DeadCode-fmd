import { GatewayError } from './errors.js';

/** Tenants are Cognito user ids (UUIDs). Anything else is rejected before it reaches storage keys. */
export function assertTenantId(id: unknown): string {
  if (typeof id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(id)) throw new GatewayError(403, 'FORBIDDEN', 'Invalid tenant', 'Sign in again');
  return id;
}

/** "+919822012345" -> "919822012345" (WhatsApp uses digits with country code, no plus). */
export function e164ToDigits(e164: string): string {
  if (!/^\+[1-9]\d{7,14}$/.test(e164)) throw new GatewayError(400, 'VALIDATION', `Invalid phone number ${e164}`, 'Use the full number with country code, e.g. +919822012345');
  return e164.slice(1);
}

/** Phone-number JIDs only: "919822012345@s.whatsapp.net" or with a device suffix ":12". Groups, LIDs and broadcasts return null. */
export function jidToE164(jid: string | null | undefined): string | null {
  const m = /^(\d{8,15})(?::\d+)?@s\.whatsapp\.net$/.exec(jid ?? '');
  return m ? `+${m[1]}` : null;
}

/** Pairing codes are 8 characters; shown as XXXX-XXXX for readability. */
export function formatPairingCode(code: string): string {
  const c = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}
