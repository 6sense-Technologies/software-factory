import { createHmac, timingSafeEqual } from 'node:crypto';

export function signBody(secret: string, body: Buffer): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

export function verifySignature(secret: string, body: Buffer, header: string | undefined): boolean {
  if (!header || secret.length === 0) return false;
  const expected = signBody(secret, body);
  const provided = Buffer.from(header);
  const actual = Buffer.from(expected);
  if (provided.length !== actual.length) return false;
  return timingSafeEqual(provided, actual);
}
