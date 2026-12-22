import { verifyProtocolAccessToken, type ProtocolAuthRequest } from '@zhin.js/http';

export function verifyNapCatAccessToken(
  accessToken: string | undefined,
  request: ProtocolAuthRequest,
): boolean {
  // Same rule as the reverse sockets: without a configured token only direct loopback callers are admitted.
  return verifyProtocolAccessToken(accessToken, request);
}
