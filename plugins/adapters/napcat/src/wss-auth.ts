import { createHmac } from 'node:crypto';
import { timingSafeEqualString, verifyProtocolAccessToken, type ProtocolAuthRequest } from '@zhin.js/http';

export function verifyNapCatAccessToken(
  accessToken: string | undefined,
  request: ProtocolAuthRequest,
): boolean {
  // Same rule as the reverse sockets: without a configured token only direct loopback callers are admitted.
  return verifyProtocolAccessToken(accessToken, request);
}

/** NapCat signs an HTTP report with the shared token: `X-Signature: sha1=<HMAC-SHA1 of the raw body>`. */
export function verifyNapCatSignature(accessToken: string | undefined, signature: string | null, rawBody: string): boolean {
  if (!accessToken || !signature) return false;
  return timingSafeEqualString(signature, `sha1=${createHmac('sha1', accessToken).update(rawBody).digest('hex')}`);
}
