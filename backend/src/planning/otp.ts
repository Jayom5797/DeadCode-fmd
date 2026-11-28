import { sha256Hex } from '@findmydeal/core';

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_FAILED_ATTEMPTS = 5;
export const OTP_DIGITS = 6;

/** Cryptographically random numeric OTP with uniform distribution (rejection sampling). */
export function generateOtp(): string {
  const limit = 10 ** OTP_DIGITS;
  const max = Math.floor(0x1_0000_0000 / limit) * limit;
  const buf = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < max) return String(buf[0] % limit).padStart(OTP_DIGITS, '0');
  }
}

/** OTP hashes are bound to the agreement so an OTP for one agreement never works for another. */
export function otpHash(otp: string, agreementId: string): Promise<string> {
  return sha256Hex(`${agreementId}:${otp}`);
}

export type OtpCheck = 'ok' | 'expired' | 'locked' | 'mismatch' | 'notIssued';

export async function checkOtp(
  otp: string, agreementId: string, issued: { hash: string; expiresAt: string; failedAttempts: number } | null, now: string,
): Promise<OtpCheck> {
  if (!issued) return 'notIssued';
  if (issued.failedAttempts >= OTP_MAX_FAILED_ATTEMPTS) return 'locked';
  if (Date.parse(now) > Date.parse(issued.expiresAt)) return 'expired';
  if (!/^\d+$/.test(otp) || otp.length !== OTP_DIGITS) return 'mismatch';
  return (await otpHash(otp, agreementId)) === issued.hash ? 'ok' : 'mismatch';
}

/** Random URL-safe token for the dealer's agreement link; only its hash is stored. */
export function generateToken(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}

export function tokenHash(token: string): Promise<string> {
  return sha256Hex(`agreement-token:${token}`);
}
