import { createHash, timingSafeEqual } from 'node:crypto';

export function matchesOtpHash(stored: unknown, otp: string): boolean {
  if (typeof stored !== 'string' || !/^[0-9a-f]{64}$/.test(stored)) return false;
  const digest = createHash('sha256').update(otp).digest('hex');
  return timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(digest, 'hex'));
}
